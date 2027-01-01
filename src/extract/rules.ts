// 从现有的口径抽候选：几个活动写了同样的条件，提一个客群；一种算法的汇总，提一个函数。约定见实施计划第 16 节的 M7。
// 只看口径，看不到本体。读口径时函数引用已经展开，客群引用在这里展开，所以起过名字的也会抽出来。
import { createHash } from 'node:crypto';
import { aggregatesIn, withoutQuotes } from '../rules/functions.ts';
import type { RuleFile, RuleSet } from '../rules/load.ts';
import { AGGREGATES, type Condition, type FunctionRule, type Group, type Op, type Path } from '../rules/schema.ts';
import { pascal, uniqueNames, type Place, type RuleCandidate } from './candidate.ts';

type Compute = FunctionRule['compute'];
type Fields = Record<string, unknown>;

const before = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** 可以换的地方：写着数的，和函数定义里写着 $参数 的。 */
const isSlot = (value: unknown) => typeof value === 'number' || (typeof value === 'string' && value.startsWith('$'));
/** 只看样子，不看数是几。 */
const outline = (part: unknown) => JSON.stringify(part, (_key, value: unknown) => (isSlot(value) ? '#' : value));

/** 意思一样的几种写法排成同一个样子：去掉引文，拆掉只有一条的 all 和 any；字段、all 和 any 里的几条、in 的取值，先后都不算。 */
function tidy(part: unknown): unknown {
  if (Array.isArray(part)) return part.map(tidy);
  if (typeof part !== 'object' || part === null) return part;
  const { quote: _, ...rest } = part as Fields;
  for (const kind of ['all', 'any']) {
    if (!(kind in rest)) continue;
    const items = (rest[kind] as unknown[]).map(tidy);
    if (items.length === 1) return items[0];
    // 先按样子排，同一个样子的再按数排，这样两处只差几个数的，数的先后也对得上
    return { [kind]: items.sort((a, b) => before(outline(a), outline(b)) || before(JSON.stringify(a), JSON.stringify(b))) };
  }
  return Object.fromEntries(Object.entries(rest).sort(([a], [b]) => before(a, b)).map(([key, value]) => {
    if (key === 'value' && rest.op === 'in') return [key, [...value as unknown[]].sort((a, b) => (typeof a === 'number' && typeof b === 'number' ? a - b : before(String(a), String(b))))];
    const inner = tidy(value);
    // where 里至少要有一层 all 或 any
    return [key, key === 'where' && !('all' in (inner as object) || 'any' in (inner as object)) ? { all: [inner] } : inner];
  }));
}

/** 两个条件的写法一样不一样，比这个。 */
export const keyOf = (condition: Condition | Group): string => JSON.stringify(tidy(condition));
/** 两种汇总的算法一样不一样，比这个。数和 $参数 都不算。 */
export const shapeOf = (compute: Compute): string => outline(tidy(compute));

// ---------- 客群 ----------

/** 引用客群的，返回客群的定义。 */
const definitionOf = (c: Condition | Group, segments: RuleSet['segments']): Group | undefined =>
  ('is_a' in c && !('path' in c) ? segments.find((s) => s.rule.segment === c.is_a)?.rule.when : undefined);

/** 客户这一层引用的客群，都换成它的定义。发布检查过，不会成环。 */
function expanded(c: Condition | Group, segments: RuleSet['segments']): Condition {
  if ('all' in c) return { all: c.all.map((item) => expanded(item, segments)) };
  if ('any' in c) return { any: c.any.map((item) => expanded(item, segments)) };
  const definition = definitionOf(c, segments);
  return definition ? expanded(definition, segments) : c;
}

/** 一条条件，和它里面一层层的每一条。客群里的几条，位置都算在引用它的那一行。 */
function* conditionsIn(c: Condition | Group, segments: RuleSet['segments'], path: Path, inSegment = false): Generator<{ condition: Condition; path: Path }> {
  const definition = definitionOf(c, segments);
  if (definition) return yield* conditionsIn(definition, segments, path, true);
  const kind = 'all' in c ? 'all' : 'any';
  const items = 'all' in c ? c.all : 'any' in c ? c.any : [];
  if (items.length !== 1) yield { condition: expanded(c, segments), path }; // 只有一条的 all，和里面那一条是一回事
  for (const [i, item] of items.entries()) yield* conditionsIn(item, segments, inSegment ? path : [...path, kind, i], inSegment);
}

const placeOf = ({ file, locate }: RuleFile<unknown>, path: Path, rule: string): Place => ({ file, ...locate(path), rule });

/** 活动口径里客户这一层的每一种条件，各在哪几个活动里。一个活动写了几次只算一次。策略是排除条件，不算。 */
export function conditionsByKey({ campaigns, segments }: RuleSet): Map<string, { condition: Condition; places: Place[] }> {
  const found = new Map<string, { condition: Condition; places: Place[] }>();
  for (const file of campaigns) {
    for (const { condition, path } of conditionsIn(file.rule.when, segments, ['when'])) {
      const key = keyOf(condition);
      if (!found.has(key)) found.set(key, { condition: tidy(condition) as Condition, places: [] });
      const { places } = found.get(key)!;
      if (!places.some((p) => p.file === file.file)) places.push(placeOf(file, path, file.rule.rule));
    }
  }
  return found;
}

/** 现有的客群，写法到名字。 */
export const segmentKeys = ({ segments }: RuleSet): Map<string, string> =>
  new Map(segments.map((s) => [keyOf(expanded(s.rule.when, segments)), s.rule.segment]));

// ---------- 函数 ----------

type Slot = { property: string; suffix: string; value: number | string; put: (value: unknown) => void };

/** 算法里可以换的每一处，照整理过的先后。put 改的是 part 本身。 */
function* slotsIn(part: unknown): Generator<Slot> {
  if (typeof part !== 'object' || part === null) return;
  const fields = part as Fields;
  if (typeof fields.path === 'string' && 'op' in fields) {
    const { path: property, op, value } = fields;
    if (Array.isArray(value)) {
      const suffixes = op === 'between' ? ['_from', '_to'] : value.map((_, i) => `_${i + 1}`);
      for (const [i, item] of value.entries()) if (isSlot(item)) yield { property, suffix: suffixes[i]!, value: item, put: (v) => { value[i] = v; } };
    } else if (isSlot(value)) yield { property, suffix: '', value: value as number | string, put: (v) => { fields.value = v; } };
    return;
  }
  for (const inner of Object.values(fields)) yield* slotsIn(inner);
}
/** 函数定义里可以换的每一处，先后和同一种算法的候选对得上。value 是 $参数 或者固定的数。 */
export const slotsOf = (compute: Compute): Omit<Slot, 'put'>[] => [...slotsIn(tidy(compute))].map(({ put: _, ...slot }) => slot);
export const slotValues = (compute: Compute): (number | string)[] => slotsOf(compute).map((s) => s.value);

/** 一条汇总去掉比较，剩下的就是算法。 */
export function computeOf(condition: Condition): Compute {
  const fn = AGGREGATES.find((f) => f in condition)!;
  const { op: _op, value: _value, value_from: _from, ...tally } = (condition as unknown as Record<string, Fields>)[fn]!;
  return { [fn]: tally } as Compute;
}

/** 照 written 原来写的先后，把里面的数换成 named 里的 $参数。两个的算法要一样。 */
export function parametrize(written: Compute, named: Compute): Compute {
  const params = slotValues(named);
  const left = slotsOf(written).map((slot, i) => ({ ...slot, param: params[i]! }));
  const compute = withoutQuotes(written);
  for (const { property, suffix, value, put } of slotsIn(compute)) {
    // in 的几个取值整理时排过先后，位置对不上的只看数
    const same = left.filter((l) => l.property === property && l.value === value);
    const found = same.find((l) => l.suffix === suffix) ?? same[0]!;
    left.splice(left.indexOf(found), 1);
    put(found.param);
  }
  return compute;
}

function functionsIn({ campaigns, segments, policies }: RuleSet): { compute: Compute; seen: Record<string, number>[]; places: Place[] }[] {
  const found = new Map<string, { compute: Compute; params: string[]; seen: Record<string, number>[]; places: Place[] }>();
  // 写在客群里的算在客群头上，引用这个客群的活动不再算一遍
  const written = [
    ...campaigns.map((file) => ({ file, rule: file.rule.rule, group: file.rule.when, at: 'when' })),
    ...segments.map((file) => ({ file, rule: file.rule.segment, group: file.rule.when, at: 'when' })),
    ...policies.map((file) => ({ file, rule: file.rule.policy, group: file.rule.unless, at: 'unless' })),
  ];
  for (const { file, rule, group, at } of written) {
    for (const { path, condition } of aggregatesIn(group, [at])) {
      const compute = tidy(computeOf(condition)) as Compute;
      const key = outline(compute);
      const slots = [...slotsIn(compute)];
      if (!found.has(key)) {
        const params = uniqueNames(slots.map(({ property, suffix }) => { const name = `${snake(property)}${suffix}`; return { short: name, long: name }; }));
        for (const [i, slot] of slots.entries()) slot.put(`$${params[i]!}`);
        found.set(key, { compute, params, seen: [], places: [] });
      }
      const { params, seen, places } = found.get(key)!;
      const values = Object.fromEntries(slots.map((s, i) => [params[i]!, s.value as number]));
      if (!seen.some((other) => JSON.stringify(other) === JSON.stringify(values))) seen.push(values);
      places.push(placeOf(file, path, rule));
    }
  }
  return [...found.values()].map(({ params: _, ...rest }) => rest);
}

// ---------- 默认的名字：条件里写着什么就叫什么，和本体里的多半不同，要人改 ----------

/** 小写加下划线，函数名和参数名都要这个样子。 */
export const snake = (...parts: string[]): string =>
  parts.flatMap((part) => part.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/)).filter((word) => word !== '').join('_');

const OP_WORDS: Record<Op, string> = { '=': '', '!=': 'not', '<': 'below', '<=': 'atMost', '>': 'above', '>=': 'atLeast', between: 'between', in: 'in' };
/** 几个值之间隔一个词，不然 0 和 30 连起来就看成 30 了。 */
const comparisonWords = (op: Op, value: unknown): string[] =>
  [OP_WORDS[op], ...[value ?? []].flat().map(String).flatMap((v, i) => (i === 0 ? [v] : [op === 'between' ? 'to' : 'or', v]))];

/** 条件里的词，照先后。 */
function wordsIn(c: Condition): string[] {
  if ('all' in c) return c.all.flatMap(wordsIn);
  if ('any' in c) return ['any', ...c.any.flatMap(wordsIn)];
  if ('is_a' in c) return [c.is_a];
  if ('is_not_a' in c) return ['not', c.is_not_a];
  if ('exists' in c) return [c.exists.link, ...wordsIn(c.exists.where as Condition)];
  if ('not_exists' in c) return ['no', c.not_exists.link, ...wordsIn(c.not_exists.where as Condition)];
  if ('path' in c) return [c.path, ...comparisonWords(c.op, c.value)];
  const fn = AGGREGATES.find((f) => f in c)!;
  const { link, path = link, where, op, value } = (c as unknown as Record<string, { link: string; path?: string; where: Condition; op: Op; value?: unknown }>)[fn]!;
  return [fn, path, ...wordsIn(where), ...comparisonWords(op, value)];
}
/** 汇总里固定不变的词：算什么，哪一类记录。 */
function fixedWordsIn(part: unknown): string[] {
  if (typeof part !== 'object' || part === null) return [];
  const { is_a: cls, value } = part as Fields;
  if (typeof cls === 'string') return [cls];
  if (value !== undefined) return [value].flat().filter((v): v is string => typeof v === 'string' && !isSlot(v));
  return Object.values(part).flatMap(fixedWordsIn);
}

/** rules 要是编译通过的，发布里的都是。 */
export function extractRules(rules: RuleSet): RuleCandidate[] {
  /** 出处就是写法本身：改了名字、换了行号，还认得出是同一条。 */
  const idOf = (kind: string, key: string) => `rules:${kind}:${createHash('sha256').update(key).digest('hex').slice(0, 12)}`;
  const segments = [...conditionsByKey(rules)].filter(([, { places }]) => places.length >= 2);
  const segmentNames = uniqueNames(segments.map(([, { condition }]) => { const name = pascal(...wordsIn(condition)); return { short: name, long: name }; }));
  const functions = functionsIn(rules);
  const functionNames = uniqueNames(functions.map(({ compute }) => {
    const [fn, { link, path = link.replace(/^has(?=[A-Z])/, ''), where }] = Object.entries(compute)[0] as [string, { link: string; path?: string; where: Group }];
    const name = snake(fn, path, ...fixedWordsIn(where));
    return { short: name, long: name };
  }));
  return [
    ...segments.map(([key, { condition, places }], i): RuleCandidate => ({ id: idOf('segment', key), name: segmentNames[i]!, source: 'rules', kind: 'segment', when: condition, places })),
    ...functions.map(({ compute, seen, places }, i): RuleCandidate => ({ id: idOf('function', shapeOf(compute)), name: functionNames[i]!, source: 'rules', kind: 'function', compute, seen, places })),
  ];
}
