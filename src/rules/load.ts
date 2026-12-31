// 读口径文件和函数：YAML 解析、结构校验、把函数引用展开。名字和类型的检查在 compile.ts。
import { parse as splitPath } from 'node:path';
import { isNode, LineCounter, parseDocument } from 'yaml';
import type { ZodType } from 'zod';
import { aggregatesIn, collapse, expand, flawsOf, isAlike, mistakesIn, type Functions } from './functions.ts';
import {
  AGGREGATES, campaignRule, findings, functionRule, policyRule, segmentRule,
  type CampaignRule, type Condition, type Finding, type FunctionRule, type Path, type PolicyRule, type SegmentRule,
} from './schema.ts';
import { oneLine } from './write.ts';

/** 口径文件或者函数文件里的一处问题。 */
export type Problem = {
  file: string;
  line: number | null;
  /** 条件的位置，例如 when.all[1].exists.where.all[0]。 */
  at: string;
  message: string;
};

export class RuleProblems extends Error {
  readonly problems: Problem[];

  constructor(problems: Problem[]) {
    super(problems.map((p) => `${p.file}${p.line === null ? '' : `:${p.line}`}  ${p.at === '' ? '' : `${p.at}  `}${p.message}`).join('\n'));
    this.name = 'RuleProblems';
    this.problems = problems;
  }
}

export type RuleFile<T> = {
  file: string;
  rule: T;
  /** 某个位置在文件的第几行、怎么写，只用来报错。 */
  locate: (path: Path) => Pick<Problem, 'line' | 'at'>;
};

/** 口径里引用的函数已经展开成聚合。 */
export type RuleSet = {
  functions: RuleFile<FunctionRule>[];
  campaigns: RuleFile<CampaignRule>[];
  segments: RuleFile<SegmentRule>[];
  policies: RuleFile<PolicyRule>[];
};

export const showPath = (path: Path): string =>
  path.map((step, i) => (typeof step === 'number' ? `[${step}]` : i === 0 ? step : `.${step}`)).join('');

/** 读一个文件，结构对了就返回。有问题的都加进 problems，返回空。rewrite 在校验结构之前改写内容，函数引用在这里展开。 */
export function parseFile<T>(
  file: string, text: string, schema: ZodType<T>, problems: Problem[],
  rewrite: (raw: unknown, report: (finding: Finding) => void) => unknown = (raw) => raw,
): RuleFile<T> | null {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines, prettyErrors: false });
  for (const e of doc.errors) problems.push({ file, line: lines.linePos(e.pos[0]).line, at: '', message: `YAML 写法有错：${e.message}` });
  if (doc.errors.length > 0) return null;
  // 缺字段时位置本身不存在，退到最近的上一级
  const lineOf = (path: Path): number | null => {
    const node = doc.getIn(path, true);
    if (isNode(node) && node.range) return lines.linePos(node.range[0]).line;
    return path.length === 0 ? null : lineOf(path.slice(0, -1));
  };
  // 从引用展开出来的 count.value，文件里写的是引用自己的 value；where 里的那些文件里没有，算在引用头上
  const written = (path: Path): Path => {
    const i = path.findIndex((step, n) => AGGREGATES.some((fn) => fn === step) && doc.hasIn([...path.slice(0, n), 'function']));
    if (i < 0) return path;
    const own = [...path.slice(0, i), ...path.slice(i + 1, i + 2)];
    return doc.hasIn(own) ? own : path.slice(0, i);
  };
  const locate = (path: Path) => ({ line: lineOf(written(path)), at: showPath(written(path)) });
  const report = ({ path, message }: Finding) => { problems.push({ file, ...locate(path), message }); };
  const result = schema.safeParse(rewrite(doc.toJS(), report));
  if (result.success) return { file, rule: result.data, locate };
  result.error.issues.flatMap((i) => findings(i)).forEach(report);
  return null;
}

/**
 * files 是路径到全文。只看 rules/ 和 functions/ 下的 .yaml，有问题就把全部问题一起抛出。
 * forRelease 是存发布时多守的两条：口径里的聚合只能写成函数引用，策略要写明属于哪一层。
 * 以前的发布没有函数、没有分层，起草的模型也不知道有函数，一样读得进来。
 */
export function parseRules(files: Record<string, string>, { forRelease = false } = {}): RuleSet {
  const problems: Problem[] = [];
  const own = (directory: string) => Object.keys(files).filter((f) => f.startsWith(`${directory}/`)).sort();
  const misplaced = (file: string, message: string) => { problems.push({ file, line: null, at: '', message }); };
  for (const file of own('rules')) {
    if (!/^rules\/(campaigns|segments|policies)\/[^/]+\.yaml$/.test(file)) misplaced(file, '口径文件要放在 rules/ 的 campaigns、segments、policies 下，扩展名是 .yaml');
  }

  const functions = own('functions').flatMap((file) => {
    if (!/^functions\/[^/]+\.yaml$/.test(file)) {
      misplaced(file, '函数文件直接放在 functions/ 下，扩展名是 .yaml');
      return [];
    }
    const parsed = parseFile(file, files[file]!, functionRule, problems);
    if (!parsed) return [];
    const flaws = [...flawsOf(file, parsed.rule)];
    for (const { path, message } of flaws) problems.push({ file, ...parsed.locate(path), message });
    return flaws.length === 0 ? parsed : [];
  });
  // 文件名和它自己写的名字对不上时，不知道引用是照哪个写的，两个都占着
  const claimed = own('functions').flatMap((file) => [splitPath(file).name, ...(/^function:\s*(\w+)/m.exec(files[file]!)?.slice(1) ?? [])]);
  const definitions: Functions = new Map([...claimed.map((name) => [name, null] as const), ...functions.map((f) => [f.rule.function, f.rule] as const)]);

  /** 直接写着的聚合该怎么改。条件对不上的不替人定，只说先看哪几个。 */
  function advice({ quote, ...condition }: Condition): string {
    const named = collapse(condition, functions);
    if ('function' in named) return `写成 ${oneLine(named)}${quote === undefined ? '' : '，quote 照旧'}`;
    const alike = functions.filter((f) => isAlike(f.rule.compute, condition));
    if (alike.length > 0) return `先看 ${alike.map((f) => f.file).join('、')} 能不能用，条件对不上再加一个`;
    return functions.length < own('functions').length ? 'functions/ 里有没写对的，先改好' : 'functions/ 里没有算这个的，先加一个';
  }
  function rewrite(raw: unknown, report: (finding: Finding) => void): unknown {
    for (const { path, condition } of forRelease ? aggregatesIn(raw) : []) report({ path, message: `汇总要引用函数，${advice(condition)}` });
    return expand(raw, definitions, report);
  }
  const parse = <T>(directory: string, schema: ZodType<T>): RuleFile<T>[] =>
    own(`rules/${directory}`).flatMap((file) => parseFile(file, files[file]!, schema, problems, rewrite) ?? []);
  const rules: RuleSet = {
    functions, campaigns: parse('campaigns', campaignRule), segments: parse('segments', segmentRule), policies: parse('policies', policyRule),
  };
  // 名单的排法不是条件，不展开，引用得对不对在这里看
  for (const f of rules.campaigns) {
    for (const { path, message } of f.rule.order ? mistakesIn(f.rule.order, definitions, ['order']) : []) problems.push({ file: f.file, ...f.locate(path), message });
  }
  for (const f of forRelease ? rules.policies : []) {
    if (f.rule.layer === undefined) problems.push({ file: f.file, ...f.locate(['layer']), message: '策略要写明属于哪一层：suitability 是适合，两种情况都看；contact 是能联系，主动联系时才看' });
  }
  if (problems.length > 0) throw new RuleProblems(problems);
  return rules;
}
