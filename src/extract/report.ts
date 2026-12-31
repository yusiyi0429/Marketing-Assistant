// 抽取的报告：汇总在最前，接着是多抽的、漏抽的、定义不同的、两路都给不出来的，最后是全部候选。
import { formatNumber, spaced } from '../rules/readback.ts';
import type { InRules, Judged, JudgedRule, Kind, RuleCandidate, TableCandidate } from './candidate.ts';
import type { Score } from './compare.ts';
import type { Extraction } from './extract.ts';

type Shown = Judged<TableCandidate> | JudgedRule;

const KIND_WORDS: Record<Kind, string> = {
  class: '类', subclass: '下级类', property: '属性', relation: '关系', inverse: '反方向的关系', derived: '日期换算', segment: '客群', function: '函数',
};

const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
const table = (head: string[], rows: string[][]) => (rows.length === 0 ? '没有。' : [head, head.map(() => '---'), ...rows].map((row) => `| ${row.map(cell).join(' | ')} |`).join('\n'));

/** 汇总的每一行，命令行也用它。最后一行是这一路的合计。 */
export function summaryOf({ tables, rules }: Extraction) {
  const row = (source: string, kind: string, scores: Score[]) => {
    const sum = (count: (s: Score) => number) => scores.reduce((total, s) => total + count(s), 0);
    return {
      来源: source, 种类: kind, 候选: sum((s) => s.candidates), 对上: sum((s) => s.matched), 其中定义不同: sum((s) => s.different),
      多抽: sum((s) => s.extra), 参考答案: sum((s) => s.reference), 漏抽: sum((s) => s.missed.length),
    };
  };
  return ([['表结构', tables.scores], ['现有口径', rules.scores]] as const).flatMap(([source, scores]) => [...scores.map((s) => row(source, KIND_WORDS[s.kind], [s])), row(source, '合计', scores)]);
}

export function sourceOf(c: Shown): string {
  if (c.source === 'rules') return c.places.map((p) => `${p.rule}（${p.file}${p.line === null ? '' : `:${p.line}`}）`).join('、');
  return c.kind === 'class' ? c.table : `${c.table}.${c.column}`;
}
export function dataOf(c: Shown): string {
  if (c.source === 'tables') {
    const { count, unit, empty = 0, distinct } = c.data;
    return [`${formatNumber(count)} ${unit}`, ...(empty > 0 ? [`空的 ${formatNumber(empty)}`] : []), ...(distinct !== undefined ? [`${formatNumber(distinct)} ${c.kind === 'relation' || c.kind === 'inverse' ? '个不同的' : '种'}`] : [])].join('，');
  }
  return c.reach.map(({ params, customers }) => {
    const filled = Object.entries(params).map(([param, value]) => `${param}=${value}`).join('，');
    return `${filled === '' ? '' : `${filled} 时 `}${formatNumber(customers)} 人${c.kind === 'function' ? '有记录' : ''}`;
  }).join('；');
}
export function rulesOf(use: InRules): string {
  switch (use.status) {
    case 'used': return `在用：${use.by.slice(0, 3).join('、')}${use.by.length > 3 ? ` 等 ${use.by.length} 处` : ''}`;
    case 'usable': return '能写，现在没有谁用';
    case 'after_adoption': return use.needs.length === 0 ? '采纳以后能写' : `连同 ${use.needs.join('、')} 一起采纳就能写`;
    case 'blocked': return `写不了：${use.reason}`;
  }
}
const named = (c: Shown) => `\`${c.name}\``;

export function reportOf(extraction: Extraction): string {
  const { release, asOf, datasetAsOf, tables, rules, coverage, beyond } = extraction;
  const all: Shown[] = [...tables.candidates, ...rules.candidates];
  const { values } = tables;
  const summary = summaryOf(extraction);
  const properties = tables.scores.find((s) => s.kind === 'property')!;
  /** 对上的里面，本体里其实是关系的有几条。 */
  const crossed = properties.matched - (properties.reference - properties.missed.length);
  const missed = [...tables.scores, ...rules.scores].flatMap((s) => s.missed);
  const reasons = Map.groupBy(coverage.uncovered, (u) => u.reason);
  const matchedIn = (kind: RuleCandidate['kind']) => rules.scores.find((s) => s.kind === kind)!.matched;

  const sections = [
    `# 抽取候选，和手写的本体比`,
    `程序从表结构和现有的口径抽的，没有调用模型。依据：发布 ${release}，基准日 ${asOf}；日期列往前还是往后，按数据的基准日 ${datasetAsOf} 判断。`,
    `## 汇总`,
    table(Object.keys(summary[0]!), summary.map((row) => Object.values(row).map((v) => (typeof v === 'number' ? formatNumber(v) : v)))),
    [
      '参考答案是本体里这一路该给得出来的：表结构看有绑定的，口径看现有的客群和函数。',
      ...(crossed > 0 ? [`有 ${crossed} 条关系在表里没有外键，抽成了属性。算对上、定义不同，所以属性对上的比参考答案多，关系那一行也不算漏。`] : []),
      `文本列的取值另算：本体里有 ${values.reference} 个，抽到 ${values.found} 个，多出 ${values.extra.length} 个。`,
      `口径这一路的数偏好看：对上的 ${matchedIn('segment')} 个客群和 ${matchedIn('function')} 个函数，口径里本来就在引用，抽取先把引用展开、再认出来，所以有一部分是必然的。真正新找到的是多抽的那几条。`,
      '表结构这一路的规则是看着现在这几张表写的，换一套表能不能抽得这么准，这里看不出来。',
    ].map((line) => `- ${line}`).join('\n'),
    `## 多抽的`,
    table(['名字', '种类', '出处', '定义', '数据里', '口径里'], all.filter((c) => c.ontology === null).map((c) => [named(c), KIND_WORDS[c.kind], sourceOf(c), c.definition, dataOf(c), rulesOf(c.rules)])),
    `## 漏抽的`,
    table(['种类', '本体里', '为什么'], [
      ...missed.map((m) => [KIND_WORDS[m.kind], `${m.label} \`${m.name}\``, m.reason]),
      ...values.missed.map((v) => ['取值', `${v.label} \`${v.property}\` = \`${v.code}\``, v.reason]),
    ]),
    `## 定义不同的`,
    table(['候选', '本体里', '哪里不同'], all.flatMap((c) => (c.ontology && c.ontology.differences.length > 0 ? [[named(c), `${c.ontology.label} \`${c.ontology.name}\``, c.ontology.differences.join('；')]] : []))),
    `## 两路都给不出来的`,
    `本体一共 ${coverage.terms} 个类和属性：表结构给得出 ${coverage.tables} 个，口径另外给得出 ${coverage.rules} 个，剩下 ${coverage.uncovered.length} 个。`,
    table(['为什么', '类', '属性'], [...reasons].map(([reason, terms]) => [reason, ...(['class', 'property'] as const).map((kind) => terms.filter((t) => t.kind === kind).map((t) => `${t.label} \`${t.name}\``).join('、'))])),
    `下面这些两路都不给，要人写：${beyond.labels} 个中文标签，${beyond.synonyms} 个同义词，${beyond.comments} 条说明，${beyond.units} 个单位，${beyond.ranges} 处取值范围。`,
    ...([['表结构', tables.scores], ['现有口径', rules.scores]] as const).flatMap(([source, scores]) => [
      `## 全部候选：${source}`,
      ...scores.flatMap(({ kind }) => [
        `### ${KIND_WORDS[kind]}`,
        table(['名字', '出处', '定义', '本体里', '数据里', '口径里'], all.filter((c) => c.kind === kind).map((c) => [named(c), sourceOf(c), c.definition, c.ontology ? `${c.ontology.label} \`${c.ontology.name}\`` : '没有', dataOf(c), rulesOf(c.rules)])),
      ]),
    ]),
    `## 没有抽的列`,
    table(['列', '为什么'], tables.skipped.map((s) => [`${s.table}.${s.column}`, s.reason])),
  ];
  return `${sections.map(spaced).join('\n\n')}\n`;
}
