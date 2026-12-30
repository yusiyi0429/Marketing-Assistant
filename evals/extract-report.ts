// 从文档抽取的报告：先是合计，再是漏抽、多抽、定义不同，最后是扔掉的和起的中文名。
import type { DocumentRun } from '../src/extract/documents.ts';
import { showCost, sumCost } from '../src/llm/price.ts';
import type { Expected, JudgedDocument, Kind, NameScore } from './extract-score.ts';

const KINDS: Record<Kind, string> = { class: '类', property: '属性', synonym: '同义词' };
const BY = { word: '同一个词', before: '事先写好的说法', after: '看过结果补的说法' };
const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
const table = (head: string[], rows: string[][]) => (rows.length === 0 ? '没有。' : [head, head.map(() => '---'), ...rows].map((r) => `| ${r.map(cell).join(' | ')} |`).join('\n'));
const file = (doc: string) => doc.replace(/^campaign_docs\//, '').replace(/\.md$/, '');

export type Scored = { model: string; runs: DocumentRun[]; failures: string[]; judged: JudgedDocument[]; expected: Expected[]; names: NameScore[]; costs: (number | null)[] };

export function summaryOf({ judged, expected }: Scored) {
  return (Object.keys(KINDS) as Kind[]).map((kind) => {
    const [own, wanted] = [judged.filter((c) => c.kind === kind), expected.filter((e) => e.kind === kind)];
    const got = (literal: boolean) => { const some = wanted.filter((e) => e.literal === literal); return some.length === 0 ? '' : `${some.filter((e) => e.found !== null).length}/${some.length}`; };
    return {
      种类: KINDS[kind], 候选: own.length, 对上: own.filter((c) => c.status === 'expected').length, 表结构已经有: own.filter((c) => c.status === 'known').length,
      多抽: own.filter((c) => c.status === 'extra').length, 文档里有这个词的抽到: got(true), 要概括的抽到: got(false),
    };
  });
}

export function reportOf(scored: Scored): string {
  const { model, runs, failures, judged, expected, names, costs } = scored;
  const summary = summaryOf(scored);
  const places = (c: JudgedDocument) => `${c.places.length} 份：${c.places.slice(0, 3).map((p) => file(p.doc)).join('、')}${c.places.length > 3 ? ' 等' : ''}`;
  const dropped = runs.flatMap((r) => r.dropped.map((d) => ({ ...d, doc: r.doc })));
  return `${[
    '# 从活动文档抽候选，和手写的本体比',
    `${model}，${runs.length} 份文档，调用 ${costs.length} 次，${showCost(sumCost(costs))}。模型只看到表名、列名和一份文档，看不到手写的本体。`,
    '## 汇总', table(Object.keys(summary[0]!), summary.map((r) => Object.values(r).map(String))),
    '只认字面：是本体里的标签、同义词，或者 evals/extract-aliases.ts 里写着的说法，才算对上。几份文档抽到同一条的只算一条。',
    ...(failures.length > 0 ? ['## 没有跑完的', failures.map((f) => `- ${f}`).join('\n')] : []),
    '## 漏抽的', table(['种类', '本体里', '文档里'], expected.filter((e) => e.found === null).map((e) => [KINDS[e.kind], `${e.label} \`${e.name}\``, e.literal ? '有这个词' : '没有这个词，要概括'])),
    '## 抽到的', table(['种类', '本体里', '靠什么对上'], expected.flatMap((e) => (e.found === null ? [] : [[KINDS[e.kind], `${e.label} \`${e.name}\``, BY[e.found]]]))),
    '## 定义不同的', table(['候选', '种类', '哪里不同'], judged.filter((c) => c.status !== 'extra' && c.differences.length > 0).map((c) => [c.label, KINDS[c.kind], c.differences.join('；')])),
    '## 多抽的', ...(Object.keys(KINDS) as Kind[]).flatMap((kind) => [
      `### ${KINDS[kind]}`,
      table(['候选', kind === 'class' ? '上级' : '属于', '定义', '在哪几份', '原句'], judged.filter((c) => c.kind === kind && c.status === 'extra').map((c) => [c.label, c.of.join('、'), [c.definition, ...c.differences].filter(Boolean).join('。'), places(c), c.places[0]!.quote])),
    ]),
    '## 程序扔掉的', table(['候选', '文档', '为什么', '模型写的原句'], dropped.map(({ candidate: c, doc, reason }) => [c.kind === 'synonym' ? c.phrase : c.label, file(doc), reason, c.quote])),
    '## 表和列的中文名', `${names.filter((n) => n.same).length}/${names.length} 和本体的标签或同义词相同。`,
    table(['表或列', '模型起的', '本体里'], names.filter((n) => !n.same).map((n) => [n.at, n.proposed ?? '没有写', [n.label, ...n.synonyms].join('、')])),
  ].join('\n\n')}\n`;
}
