// 起草评测的打分：草稿和手写的口径、活动事实比。指标见实施计划第 11 节。
import { isIn, quotesOf } from '../src/agents/draft-check.ts';
import type { DraftRun } from '../src/agents/draft.ts';
import type { Preview } from '../src/engine/preview.ts';
import { sumCost } from '../src/llm/price.ts';
import type { Campaign } from '../src/semantic/campaigns.ts';

const FACTS = ['label', 'class', 'validFrom', 'validTo', 'minRiskLevel', 'benefit', 'mandatoryDisclosure'] as const;
type Fact = (typeof FACTS)[number];

export type Score = {
  doc: string;
  /** 前面几次调用的问题，最后一次还有问题就是没有通过。 */
  problems: string[][];
  firstPass: boolean;
  passed: boolean;
  /** 有缺词就没有口径可比。是误报，还是参考口径漏了文档里的要求，要对着文档看。 */
  missingTerms: string[];
  /** 圈出的人和参考口径比，多了几个、少了几个。没有口径可跑的是 null。 */
  population: { added: number; removed: number } | null;
  /** 第一次输出里的引文，几句能逐字找到。之后几次是照着报错改的，不算。 */
  quotes: { total: number; found: number };
  /** 和参考不同的活动事实。 */
  wrongFacts: { fact: Fact; draft: string | number | null; reference: string | number | null }[];
  /** 权益写得比参考长，但参考的全文都在里面，也算对。 */
  benefitCovered: boolean;
  costUsd: number | null;
  ms: number;
};

export function score(run: DraftRun, preview: Preview | null, reference: Campaign): Score {
  const { attempts, doc } = run;
  const [first, last] = [attempts[0]!, attempts.at(-1)!];
  const said = first.draft ? quotesOf(first.draft) : [];
  const facts = last.draft?.campaign;
  return {
    doc: doc.path,
    problems: attempts.map((a) => a.problems),
    firstPass: first.problems.length === 0,
    passed: last.problems.length === 0,
    missingTerms: last.draft?.missing_terms.map((t) => t.phrase) ?? [],
    population: preview?.change ? { added: preview.change.added, removed: preview.change.removed } : null,
    quotes: { total: said.length, found: said.filter((q) => isIn(doc, q)).length },
    wrongFacts: FACTS.filter((f) => facts?.[f] !== reference[f]).map((fact) => ({ fact, draft: facts?.[fact] ?? null, reference: reference[fact] })),
    benefitCovered: facts?.benefit.includes(reference.benefit) ?? false,
    costUsd: sumCost(attempts.map((a) => a.usage.costUsd)),
    ms: attempts.reduce((sum, a) => sum + a.ms, 0),
  };
}

export const samePopulation = ({ population: p }: Score): boolean => p !== null && p.added === 0 && p.removed === 0;

/** 每项指标是几分之几。 */
export function summarize(scores: Score[]): Record<string, [hit: number, total: number]> {
  const of = (test: (s: Score) => boolean): [number, number] => [scores.filter(test).length, scores.length];
  const sum = (of: (s: Score) => number) => scores.reduce((n, s) => n + of(s), 0);
  return {
    一次通过检查: of((s) => s.firstPass),
    重试后通过检查: of((s) => s.passed),
    人群和参考相同: of(samePopulation),
    没有报缺词: of((s) => s.missingTerms.length === 0),
    '引文逐字命中（第一次输出）': [sum((s) => s.quotes.found), sum((s) => s.quotes.total)],
    ...Object.fromEntries(FACTS.map((fact) => [`活动事实 ${fact}`, of((s) => !s.wrongFacts.some((w) => w.fact === fact))])),
    '活动事实 benefit，含参考全文即可': of((s) => s.benefitCovered),
  };
}
