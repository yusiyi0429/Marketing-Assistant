// 从文档抽取的报告：先是合计，再是漏抽、多抽、定义不同，最后是扔掉的和起的中文名。
import type { ActivityDoc } from '../src/agents/draft-check.ts';
import type { DocumentRun } from '../src/extract/documents.ts';
import { showCost, sumCost } from '../src/llm/price.ts';
import type { Expected, JudgedDocument, Kind, NameScore } from './extract-score.ts';

const KINDS: Record<Kind, string> = { class: '类', property: '属性', synonym: '同义词' };
const BY = { word: '同一个词', before: '事先写好的说法', after: '看过结果补的说法' };
const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
const table = (head: string[], rows: string[][]) => (rows.length === 0 ? '没有。' : [head, head.map(() => '---'), ...rows].map((r) => `| ${r.map(cell).join(' | ')} |`).join('\n'));
const file = (doc: string) => doc.replace(/^campaign_docs\//, '').replace(/\.md$/, '');

type Judgement = { judged: JudgedDocument[]; expected: Expected[] };
/** judged 和 expected 是几遍合在一起的，each 是每一遍单独判的。 */
export type Scored = Judgement & { model: string; docs: ActivityDoc[]; runs: DocumentRun[]; each: Judgement[]; failures: string[]; names: NameScore[]; costs: (number | null)[] };

export function summaryOf({ judged, expected }: Judgement) {
  return (Object.keys(KINDS) as Kind[]).map((kind) => {
    const [own, wanted] = [judged.filter((c) => c.kind === kind), expected.filter((e) => e.kind === kind)];
    const got = (literal: boolean) => { const some = wanted.filter((e) => e.literal === literal); return some.length === 0 ? '' : `${some.filter((e) => e.found !== null).length}/${some.length}`; };
    return {
      种类: KINDS[kind], 候选: own.length, 对上: own.filter((c) => c.status === 'expected').length, 表结构已经有: own.filter((c) => c.status === 'known').length,
      多抽: own.filter((c) => c.status === 'extra').length, 文档里有这个词的抽到: got(true), 要概括的抽到: got(false),
    };
  });
}

/** 只留至少两遍都抽到的。 */
export const steady = ({ judged, expected }: Judgement): Judgement => ({
  judged: judged.filter((c) => c.times >= 2), expected: expected.map((e) => (e.times >= 2 ? e : { ...e, found: null })),
});

export function reportOf(scored: Scored): string {
  const { model, docs, runs, each, failures, judged, expected, names, costs } = scored;
  const summary = [
    ...each.flatMap((one, i) => summaryOf(one).map((row) => ({ 第几遍: String(i + 1), ...row }))),
    ...(runs.length > 1 ? summaryOf(steady(scored)).map((row) => ({ 第几遍: '至少两遍', ...row })) : []),
  ];
  const places = (c: JudgedDocument) => `${c.places.length} 份：${c.places.slice(0, 3).map((p) => file(docs[p.doc - 1]!.path)).join('、')}${c.places.length > 3 ? ' 等' : ''}`;
  const times = ({ times: n }: { times: number }) => `${n}/${runs.length}`;
  const dropped = runs.flatMap((r, i) => r.dropped.map((d) => ({ ...d, run: i + 1 })));
  return `${[
    '# 从活动文档抽候选，和手写的本体比',
    `${model}，${docs.length} 份文档一次给，抽 ${runs.length} 遍，调用 ${costs.length} 次，${showCost(sumCost(costs))}。模型只看到表名、列名和文档，看不到手写的本体。`,
    '## 汇总', table(Object.keys(summary[0] ?? {}), summary.map((r) => Object.values(r).map(String))),
    '只认字面：是本体里的标签、同义词，或者 evals/extract-aliases.ts 里写着的说法，才算对上。下面几张表是几遍合在一起的，几遍都抽到的只算一条。',
    ...(failures.length > 0 ? ['## 没有跑完的', failures.map((f) => `- ${f}`).join('\n')] : []),
    '## 漏抽的', table(['种类', '本体里', '文档里'], expected.filter((e) => e.found === null).map((e) => [KINDS[e.kind], `${e.label} \`${e.name}\``, e.literal ? '有这个词' : '没有这个词，要概括'])),
    '## 抽到的', table(['种类', '本体里', '靠什么对上', '几遍抽到'], expected.flatMap((e) => (e.found === null ? [] : [[KINDS[e.kind], `${e.label} \`${e.name}\``, BY[e.found], times(e)]]))),
    '## 定义不同的', table(['候选', '种类', '哪里不同'], judged.filter((c) => c.status !== 'extra' && c.differences.length > 0).map((c) => [c.label, KINDS[c.kind], c.differences.join('；')])),
    '## 多抽的', ...(Object.keys(KINDS) as Kind[]).flatMap((kind) => [
      `### ${KINDS[kind]}`,
      table(['候选', kind === 'class' ? '上级' : '属于', '定义', '几遍抽到', '在哪几份', '原句'], judged.filter((c) => c.kind === kind && c.status === 'extra').map((c) => [c.label, c.of.join('、'), [c.definition, ...c.differences].filter(Boolean).join('。'), times(c), places(c), c.places[0]!.quote])),
    ]),
    '## 程序扔掉的', table(['候选', '第几遍', '为什么', '模型写的原句'], dropped.map(({ candidate: c, run, reason }) => [c.kind === 'synonym' ? c.phrase : c.label, String(run), reason, c.quotes.map((q) => q.quote).join('；')])),
    '## 表和列的中文名', `${names.filter((n) => n.same).length}/${names.length} 和本体的标签或同义词相同。`,
    table(['表或列', '模型起的', '本体里'], names.filter((n) => !n.same).map((n) => [n.at, n.proposed ?? '没有写', [n.label, ...n.synonyms].join('、')])),
  ].join('\n\n')}\n`;
}
