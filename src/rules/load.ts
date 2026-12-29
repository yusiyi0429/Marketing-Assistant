// 读口径文件：YAML 解析、结构校验。名字和类型的检查在 compile.ts。
import { isNode, LineCounter, parseDocument } from 'yaml';
import type { ZodType } from 'zod';
import { campaignRule, findings, policyRule, segmentRule, type CampaignRule, type Path, type PolicyRule, type SegmentRule } from './schema.ts';

/** 口径文件里的一处问题。 */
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
  /** 某个位置在文件的第几行，只用来报错。 */
  lineOf: (path: Path) => number | null;
};

export type RuleSet = {
  campaigns: RuleFile<CampaignRule>[];
  segments: RuleFile<SegmentRule>[];
  policies: RuleFile<PolicyRule>[];
};

export const showPath = (path: Path): string =>
  path.map((step, i) => (typeof step === 'number' ? `[${step}]` : i === 0 ? step : `.${step}`)).join('');

/** 读一个文件，结构对了就返回。有问题的都加进 problems，返回空。 */
export function parseFile<T>(file: string, text: string, schema: ZodType<T>, problems: Problem[]): RuleFile<T> | null {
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
  const result = schema.safeParse(doc.toJS());
  if (result.success) return { file, rule: result.data, lineOf };
  for (const { path, message } of result.error.issues.flatMap((i) => findings(i))) {
    problems.push({ file, line: lineOf(path), at: showPath(path), message });
  }
  return null;
}

/** files 是路径到全文。只看 rules/ 下的 .yaml，有问题就把全部问题一起抛出。 */
export function parseRules(files: Record<string, string>): RuleSet {
  const problems: Problem[] = [];
  const parse = <T>(directory: string, schema: ZodType<T>): RuleFile<T>[] =>
    Object.keys(files).filter((f) => f.startsWith(`rules/${directory}/`)).sort().flatMap((file) => parseFile(file, files[file]!, schema, problems) ?? []);

  for (const file of Object.keys(files)) {
    if (!file.startsWith('rules/') || /^rules\/(campaigns|segments|policies)\/[^/]+\.yaml$/.test(file)) continue;
    problems.push({ file, line: null, at: '', message: '口径文件要放在 rules/ 的 campaigns、segments、policies 下，扩展名是 .yaml' });
  }
  const rules: RuleSet = {
    campaigns: parse('campaigns', campaignRule), segments: parse('segments', segmentRule), policies: parse('policies', policyRule),
  };
  if (problems.length > 0) throw new RuleProblems(problems);
  return rules;
}
