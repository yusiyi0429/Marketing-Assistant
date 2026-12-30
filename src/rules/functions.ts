// 函数：给一种汇总起个名字，写在 functions/ 里，口径只写引用。约定见实施计划第 7.4 节。
// 读口径文件时把引用展开成原来的写法，后面的检查和生成都不知道有函数。起草时反过来，模型写的汇总换成引用。
import { isDeepStrictEqual } from 'node:util';
import type { RuleFile } from './load.ts';
import {
  AGGREGATES, call, condition, findings,
  type Aggregate, type Call, type Comparison, type Condition, type Finding, type FunctionRule, type Linked, type Path, type Reference,
} from './schema.ts';

type Compute = FunctionRule['compute'];
/** 去掉比较的聚合。path 只有 count 没有。 */
export type Tally = Linked & { path?: string };

/** 名字到定义。文件在、内容没有写对的是空，免得引用它的地方跟着再报一遍。 */
export type Functions = Map<string, FunctionRule | null>;

/** 写着 $参数 的取值，返回参数的名字。 */
const paramIn = (value: unknown): string | null => (typeof value === 'string' && value.startsWith('$') ? value.slice(1) : null);

/** 用到参数的每一处：在 compute 里的位置，和参数的名字。 */
function* usesOf(part: unknown, path: Path = []): Generator<{ path: Path; param: string }> {
  const param = paramIn(part);
  if (param !== null) yield { path, param };
  else for (const [key, inner] of children(part)) yield* usesOf(inner, [...path, key]);
}

/** 下一层的每一项。常量没有下一层。 */
const children = (part: unknown): [key: string | number, inner: unknown][] =>
  (Array.isArray(part) ? [...part.entries()] : typeof part === 'object' && part !== null ? Object.entries(part) : []);

/** $参数 换成取值，得到一条能编译的聚合。 */
export function fill(compute: Compute, values: Record<string, unknown>): { fn: Aggregate; tally: Tally } {
  const filled = JSON.parse(JSON.stringify(compute), (_key, value: unknown) => {
    const param = paramIn(value);
    return param === null ? value : values[param];
  }) as object;
  const [fn, tally] = Object.entries(filled)[0] as [Aggregate, Tally];
  return { fn, tally };
}

/** 一份定义自己对不对得上：文件名、标签、参数、算法。用到的名字本体里有没有，由 compile.ts 检查。 */
export function* flawsOf(file: string, { function: name, label, params = {}, compute }: FunctionRule): Generator<Finding> {
  if (file !== `functions/${name}.yaml`) yield { path: ['function'], message: `文件名要和函数名相同，应当是 functions/${name}.yaml` };
  const shown = [...label.matchAll(/\{(.*?)\}/g)].map((m) => m[1]!);
  for (const param of shown) if (!Object.hasOwn(params, param)) yield { path: ['label'], message: `没有参数 ${param}` };
  const uses = [...usesOf(compute, ['compute'])];
  for (const { path, param } of uses) if (!Object.hasOwn(params, param)) yield { path, message: `没有参数 ${param}` };
  for (const [param, { min, max }] of Object.entries(params)) {
    if (!shown.includes(param)) yield { path: ['label'], message: `要写上 {${param}}，不然看不出算的是哪一段` };
    if (!uses.some((u) => u.param === param)) yield { path: ['params', param], message: '算法里没有用到' };
    if (min > max) yield { path: ['params', param], message: '最小值大于最大值' };
  }
}

export function* mistakesIn({ function: name, with: values = {} }: Reference, functions: Functions, path: Path): Generator<Finding> {
  if (path.includes('where')) yield { path, message: '函数只能直接写在客户这一层，不能放进 where' };
  const definition = functions.get(name);
  if (definition === undefined) {
    const known = [...functions].flatMap(([other, isRight]) => (isRight ? other : []));
    yield { path: [...path, 'function'], message: `functions/ 里没有 ${name}${known.length === 0 ? '' : `，可以写 ${known.join('、')}`}` };
  }
  if (!definition) return;
  const { params = {} } = definition;
  for (const param of Object.keys(values)) if (!Object.hasOwn(params, param)) yield { path: [...path, 'with', param], message: `${name} 没有参数 ${param}` };
  for (const [param, { label, min, max }] of Object.entries(params)) {
    const [at, value] = [[...path, 'with', param], values[param]];
    if (value === undefined) yield { path: [...path, 'with'], message: `缺参数 ${param}（${label}）` };
    else if (!Number.isInteger(value)) yield { path: at, message: `${JSON.stringify(value)} 不对，要写整数` };
    else if (Number(value) < min || Number(value) > max) yield { path: at, message: `${value} 超出了范围，最小是 ${min}，最大是 ${max}` };
  }
}

/**
 * 把一份口径里的引用都展开成聚合。写错的报出来，先用一条别的条件占着位置，好接着查后面的。
 * 引用是一条条件，条件都在 all、any 的列表里。写在别处的不展开，留给结构校验去报。
 */
export function expand(part: unknown, functions: Functions, report: (finding: Finding) => void, path: Path = []): unknown {
  if (Array.isArray(part)) return part.map((item, i) => expand(item, functions, report, [...path, i]));
  if (typeof part !== 'object' || part === null) return part;
  if (!('function' in part) || typeof path.at(-1) !== 'number') return Object.fromEntries(Object.entries(part).map(([key, inner]) => [key, expand(inner, functions, report, [...path, key])]));

  const parsed = call.safeParse(part);
  const mistakes = parsed.success ? [...mistakesIn(parsed.data, functions, path)] : parsed.error.issues.flatMap((issue) => findings(issue, path));
  mistakes.forEach(report);
  const definition = parsed.success && functions.get(parsed.data.function);
  if (mistakes.length > 0 || !definition) return { is_a: 'Customer' };
  const { function: _, with: values = {}, quote, ...comparison } = parsed.data;
  const { fn, tally } = fill(definition.compute, values);
  return { [fn]: { ...tally, ...comparison }, ...(quote !== undefined && { quote }) };
}

/** 直接写着的聚合，连同位置。结构不对的不算，where 里的也不算，它们另有检查去报。 */
export function* aggregatesIn(part: unknown, path: Path = []): Generator<{ path: Path; condition: Condition }> {
  for (const [key, inner] of children(part)) {
    const isTally = AGGREGATES.some((fn) => fn === key) && condition.safeParse(part).success;
    if (isTally) yield { path: [...path, key], condition: part as Condition };
    else if (key !== 'where') yield* aggregatesIn(inner, [...path, key]);
  }
}

/** 引用函数的每一处，连同位置。只看结构对的。 */
export function* callsIn(part: unknown, path: Path = []): Generator<{ path: Path; call: Call }> {
  const parsed = call.safeParse(part);
  if (parsed.success) yield { path, call: parsed.data };
  else for (const [key, inner] of children(part)) yield* callsIn(inner, [...path, key]);
}

/** 去掉里里外外的引文。 */
export const withoutQuotes = <T>(part: T): T => JSON.parse(JSON.stringify(part, (key, value: unknown) => (key === 'quote' ? undefined : value))) as T;

/** 算法、记录、属性都一样，只差条件。 */
export function isAlike(a: object, b: object): boolean {
  const kindOf = (part: object) => AGGREGATES.filter((fn) => fn in part).map((fn) => {
    const { link, path } = (part as Record<Aggregate, Tally>)[fn];
    return { fn, link, path };
  });
  return isDeepStrictEqual(kindOf(a), kindOf(b));
}

/** 聚合和哪个函数算的一模一样，就换成对它的引用；都不一样的原样留着。展开回去，除了 where 里的引文都和原来相同，所以生成的查询也相同。 */
export function collapse(c: Condition, functions: RuleFile<FunctionRule>[]): Condition | Call {
  if ('all' in c) return { ...c, all: c.all.map((item) => collapse(item, functions)) as Condition[] };
  if ('any' in c) return { ...c, any: c.any.map((item) => collapse(item, functions)) as Condition[] };
  const fn = AGGREGATES.find((f) => f in c);
  if (!fn) return c;
  const { link, path, where, ...comparison } = (c as Record<Aggregate, Tally & Comparison>)[fn];
  const tally: Tally = { link, ...(path !== undefined && { path }), where: withoutQuotes(where) };
  for (const { rule: { function: name, params = {}, compute } } of functions) {
    // 参数的取值，就是写着 $参数 的那个位置上现在的数
    const values = Object.fromEntries([...usesOf(compute)].map((use) => [use.param, use.path.reduce((at: any, step) => at?.[step], { [fn]: tally })]));
    const isInRange = Object.entries(params).every(([param, { min, max }]) => Number.isInteger(values[param]) && values[param] >= min && values[param] <= max);
    if (!isInRange || !isDeepStrictEqual(fill(compute, values), { fn, tally })) continue;
    return { function: name, ...(Object.keys(values).length > 0 && { with: values }), ...comparison, ...(c.quote !== undefined && { quote: c.quote }) };
  }
  return c;
}
