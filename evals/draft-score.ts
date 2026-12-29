// 起草回归的打分：草稿和参考答案比。指标见实施计划第 11 节。
import { isIn, quotesOf, type ActivityDoc } from '../src/agents/draft-check.ts';
import type { DraftRun } from '../src/agents/draft.ts';
import { sumCost } from '../src/llm/price.ts';
import type { Campaign } from '../src/semantic/campaigns.ts';
import { digest, mergeRuns, type Case, type Tally } from './result.ts';

const FACTS = ['label', 'class', 'validFrom', 'validTo', 'minRiskLevel', 'benefit', 'mandatoryDisclosure'] as const;
type Fact = (typeof FACTS)[number];

/** 一份文档，和拿来比的答案。 */
export type Exam = {
  name: string;
  doc: ActivityDoc;
  facts: Pick<Campaign, Fact>;
  /** 参考口径圈出的人。 */
  right: Set<string>;
  /** 藏着要求的文档才有：漏掉那一条时圈出的人。 */
  careless: Set<string> | null;
  /** 有一条词汇表写不出来的要求，应当报缺词。这是报出来的说法里会有的字。 */
  mustReport: string | null;
  /** 起草几遍。 */
  times: number;
};

export type Score = {
  name: string;
  /** 文档的摘要。 */
  input: string;
  /** 前面几次调用的问题，最后一次还有问题就是没有通过。 */
  problems: string[][];
  firstPass: boolean;
  passed: boolean;
  /** 有缺词就没有口径可比。 */
  missingTerms: string[];
  /** 有一条要求该报缺词，参考口径就不能拿来比人群。 */
  mustReport: boolean;
  /** 圈出的人和参考口径比，多了几个、少了几个。报了缺词的发布不了，和没有写出口径的一样是 null。 */
  population: { added: number; removed: number } | null;
  /** 藏在注意事项里的那条要求怎么样了。没有藏的是 null。 */
  hidden: { ok: boolean; outcome: '写对了' | '报了缺词' | '悄悄漏了' | '圈出的人不同' | '报成了缺词' | '没有通过检查' } | null;
  /** 第一次输出里的引文，几句能逐字找到。之后几次是照着报错改的，不算。 */
  quotes: { total: number; found: number };
  /** 和参考不同的活动事实。 */
  wrongFacts: { fact: Fact; draft: string | number | null; reference: string | number | null }[];
  /** 权益写得比参考长，但参考的全文都在里面，也算对。 */
  benefitCovered: boolean;
  costUsd: number | null;
  ms: number;
};

const same = (a: Set<string>, b: Set<string>) => a.size === b.size && a.isSubsetOf(b);

function hiddenIn({ attempts }: Pick<DraftRun, 'attempts'>, drafted: Set<string> | null, { right, careless, mustReport }: Exam): Score['hidden'] {
  const terms = attempts.at(-1)!.draft?.missing_terms ?? [];
  if (mustReport !== null) {
    const ok = terms.some((t) => `${t.phrase}${t.why}`.includes(mustReport));
    return { ok, outcome: ok ? '报了缺词' : '悄悄漏了' };
  }
  if (careless === null) return null;
  if (drafted === null) return { ok: false, outcome: terms.length > 0 ? '报成了缺词' : '没有通过检查' };
  // 别处报了缺词，不耽误看这一条写没写
  const ok = same(drafted, right);
  return { ok, outcome: ok ? '写对了' : !same(drafted, careless) ? '圈出的人不同' : terms.length > 0 ? '报成了缺词' : '悄悄漏了' };
}

/** drafted 是草稿写出的口径圈出的人，报了缺词的也跑。没有写出口径，或者没有通过检查的是 null。 */
export function score(run: Pick<DraftRun, 'attempts'>, drafted: Set<string> | null, exam: Exam): Score {
  const { attempts } = run;
  const { doc, facts: reference, right } = exam;
  const [first, last] = [attempts[0]!, attempts.at(-1)!];
  const said = first.draft ? quotesOf(first.draft) : [];
  const facts = last.draft?.campaign;
  return {
    name: exam.name,
    input: digest(doc.text),
    problems: attempts.map((a) => a.problems),
    firstPass: first.problems.length === 0,
    passed: last.problems.length === 0,
    missingTerms: last.draft?.missing_terms.map((t) => t.phrase) ?? [],
    mustReport: exam.mustReport !== null,
    population: drafted && last.draft!.missing_terms.length === 0 ? { added: drafted.difference(right).size, removed: right.difference(drafted).size } : null,
    hidden: hiddenIn(run, drafted, exam),
    quotes: { total: said.length, found: said.filter((q) => isIn(doc, q)).length },
    wrongFacts: FACTS.filter((f) => facts?.[f] !== reference[f]).map((fact) => ({ fact, draft: facts?.[fact] ?? null, reference: reference[fact] })),
    benefitCovered: facts?.benefit.includes(reference.benefit) ?? false,
    costUsd: sumCost(attempts.map((a) => a.usage.costUsd)),
    ms: attempts.reduce((sum, a) => sum + a.ms, 0),
  };
}

export const samePopulation = ({ population: p }: Score): boolean => p !== null && p.added === 0 && p.removed === 0;

/** 一份文档一个用例，起草几遍的累加起来。 */
export function casesOf(scores: Score[]): Case[] {
  const tally = (ok: boolean): Tally => [Number(ok), 1];
  const checksOf = (s: Score): Record<string, Tally> => ({
    一次通过检查: tally(s.firstPass),
    重试后通过检查: tally(s.passed),
    ...(!s.mustReport && { 人群和参考相同: tally(samePopulation(s)), 没有误报缺词: tally(s.missingTerms.length === 0) }),
    ...(s.hidden && { 藏着的要求没有漏: tally(s.hidden.ok) }),
    '引文逐字命中（第一次输出）': [s.quotes.found, s.quotes.total],
    ...Object.fromEntries(FACTS.map((fact) => [`活动事实 ${fact}`, tally(!s.wrongFacts.some((w) => w.fact === fact))])),
    '活动事实 benefit，含参考全文即可': tally(s.benefitCovered),
  });
  return mergeRuns(scores.map((s) => ({ name: s.name, input: s.input, checks: checksOf(s) })));
}
