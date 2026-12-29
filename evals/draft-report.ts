// 起草回归的打分和报告：各项指标、藏着的要求、每份文档的结果和没有对上的地方。
import { EXAMPLES } from '../src/agents/draft-prompt.ts';
import type { DraftRun } from '../src/agents/draft.ts';
import type { ActiveRun } from '../src/engine/release.ts';
import { showCost, sumCost } from '../src/llm/price.ts';
import { customersOf } from './draft-docs.ts';
import { casesOf, samePopulation, score, type Exam, type Score } from './draft-score.ts';
import { cell, percent, runLine, spread, summarize, type Result } from './result.ts';

/** 起草一遍的结果。output 是草稿写在哪个目录。 */
export type Drafted = { exam: Exam; output: string; draft: Pick<DraftRun, 'attempts'> };
type Scored = Score & { output: string };

/** 照现在的参考答案打分，写出结果和报告。做示例的文档不计分。 */
export async function judgeDrafts(
  { at, model, fingerprints }: Pick<Result, 'at' | 'model' | 'fingerprints'>, drafted: Drafted[], failures: string[], run: ActiveRun,
): Promise<{ result: Result; report: string; scores: Scored[] }> {
  const scores: Scored[] = [];
  for (const { exam, output, draft } of drafted) {
    const { checked } = draft.attempts.at(-1)!;
    scores.push({ ...score(draft, checked && await customersOf(run, checked), exam), output });
  }
  const { median, max } = spread(scores.map((s) => s.ms));
  const [calls, costUsd] = [scores.flatMap((s) => s.problems).length, sumCost(scores.map((s) => s.costUsd))];
  const result: Result = {
    suite: 'draft', at, model, fingerprints, releaseId: run.releaseId, asOf: run.asOf,
    cases: casesOf(scores.filter((s) => !EXAMPLES.includes(s.name))),
    costs: { '一份中位（秒）': median / 1000, '一份最长（秒）': max / 1000, 每遍调用几次: calls / scores.length, '每遍费用（美元）': costUsd === null ? null : costUsd / scores.length },
  };
  return { result, report: draftReport(result, scores, failures, costUsd, calls), scores };
}

const populationOf = (s: Score) => (s.mustReport ? '不比' : samePopulation(s) ? '相同' : s.population ? `多 ${s.population.added} 少 ${s.population.removed}` : '没有口径');

function draftReport(result: Result, scores: Scored[], failures: string[], costUsd: number | null, calls: number): string {
  const shown = EXAMPLES.filter((e) => scores.some((s) => s.name === e));
  const hidden = scores.filter((s) => s.hidden !== null);
  const details = scores.flatMap((s) => [
    ...s.problems.flatMap((problems, i) => problems.map((p) => `- ${s.output}，第 ${i + 1} 次调用没有通过检查：${p}`)),
    ...s.wrongFacts.map(({ fact, draft, reference }) => `- ${s.output}，${fact} 和参考不同：草稿“${draft ?? '空'}”，参考“${reference ?? '空'}”`),
  ]);
  return [
    '# 起草回归', '',
    `${runLine(result)}${new Set(scores.map((s) => s.name)).size} 份文档，起草 ${scores.length} 遍。调用模型 ${calls} 次，${showCost(costUsd)}。`, '',
    ...(failures.length === 0 ? [] : ['没有跑完的：', '', ...failures.map((f) => `- ${f}`), '']),
    '## 各项指标', '', `${shown.length === 0 ? '' : `${shown.join('、')} 写在提示词的示例里，不计分。`}标了“不比”的，文档里有词汇表写不出来的要求，应当报缺词，不比人群。`, '',
    '| 指标 | 通过 | 比例 |', '|---|---:|---:|',
    ...Object.entries(summarize(result.cases)).map(([name, tally]) => `| ${name} | ${tally.join('/')} | ${percent(tally)} |`), '',
    '## 藏在注意事项里的要求', '', '| 文档 | 几遍里对了几遍 | 每遍怎么样 |', '|---|---:|---|',
    ...[...Map.groupBy(hidden, (s) => s.name)].map(([name, runs]) => `| ${name} | ${runs.filter((s) => s.hidden!.ok).length}/${runs.length} | ${runs.map((s) => s.hidden!.outcome).join('、')} |`), '',
    '## 各份文档', '', '| 文档 | 调用 | 通过检查 | 人群和参考 | 缺词 | 秒 |', '|---|---:|---|---|---|---:|',
    ...scores.map((s) => `| ${s.output}${EXAMPLES.includes(s.name) ? '（示例）' : ''} | ${s.problems.length} | ${s.passed ? '是' : '**否**'} | ${populationOf(s)} | ${cell(s.missingTerms.join('；'))} | ${(s.ms / 1000).toFixed(1)} |`), '',
    '## 没有对上的', '', ...(details.length === 0 ? ['没有。'] : details), '',
  ].join('\n');
}
