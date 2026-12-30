// 试算：拿一位客户，看函数、换算、客群算出来是什么，看过哪几条记录、哪几条算进去了。
// 值和判定走的是在线评估用的证据查询（generate.ts 的 evidence），这里只多取一份记录清单给人看。
// 出生日期、到期日这些原始值不给出去，只给折算后的数。
import type { TriedRecord, Trial } from '../api.ts';
import { DATA_NS } from '../config.ts';
import { judge, show } from '../engine/evidence.ts';
import type { ActiveRun } from '../engine/release.ts';
import { elapsed, fold } from '../rules/fold.ts';
import { evidence, topLevel, type Judgement } from '../rules/generate.ts';
import { awayFrom, eventOf, formatNumber, labelOf, readback, spaced } from '../rules/readback.ts';
import { CUSTOMER_ID } from '../rules/render.ts';
import { conjuncts, inline, type Node, type Records, type Tallied } from '../rules/tree.ts';
import type { ClassTerm, EnumTerm, PropertyTerm, Vocabulary } from '../semantic/vocabulary.ts';
import { select, shorten, type Row } from '../sparql.ts';

/** 哪个发布上的哪位客户。客户号已经核对过。 */
export type Subject = { run: ActiveRun; customerId: string; vocabulary: Vocabulary };

const baseOf = (p: PropertyTerm) => p.derived?.from ?? p.name;
/** 记录是不是某一类，放在哪一列。 */
const isColumn = (property: PropertyTerm, cls: ClassTerm) => `${property.name}_is_${cls.name}`;

/** 条件里用到的属性，照先后。 */
const propertiesIn = (node: Node): PropertyTerm[] =>
  node.kind === 'all' || node.kind === 'any' ? node.items.flatMap(propertiesIn) : node.kind === 'compare' || node.kind === 'class' ? [node.property] : [];
const classesIn = (node: Node): { property: PropertyTerm; class: ClassTerm }[] =>
  node.kind === 'all' || node.kind === 'any' ? node.items.flatMap(classesIn) : node.kind === 'class' ? [node] : [];

/** 一条记录身上的条件，写成和在线评估一样的判定。 */
function judgementOf(node: Node, asOf: string): Judgement {
  if (node.kind === 'all') return { all: node.items.map((n) => judgementOf(n, asOf)) };
  if (node.kind === 'any') return { any: node.items.map((n) => judgementOf(n, asOf)) };
  const leaf = { label: '', unit: null, by: null };
  if (node.kind === 'class') return { ...leaf, column: isColumn(node.property, node.class), test: { op: '=', value: true }, missing: 'fail' };
  if (node.kind === 'compare') return { ...leaf, column: baseOf(node.property), test: fold(node.property.derived, node.op, node.value, asOf), missing: node.missing };
  throw new Error(`记录身上不该有 ${node.kind}`);
}

/** 一个取回的值怎么说，例如“48 天前”“12 天后到期”“电话”“2,300 元”。 */
function said(property: PropertyTerm, raw: string | undefined, asOf: string, { properties, enumValues }: Vocabulary): string {
  const { derived, unit } = property;
  if (raw === undefined) return `没有${properties.get(baseOf(property))!.label}`;
  if (derived === null) {
    if (property.range === 'xsd:boolean') return `${raw === 'true' ? '' : '未'}${property.label}`;
    if (property.range === 'xsd:integer' || property.range === 'xsd:decimal') return `${formatNumber(Number(raw))}${unit === null ? '' : ` ${unit}`}`;
    if (property.range === 'xsd:date') return spaced(`${property.label}在${awayFrom('daysUntil', elapsed('daysUntil', raw, asOf))}`);
    return labelOf(property, raw, enumValues);
  }
  const n = elapsed(derived.by, raw, asOf);
  if (derived.by === 'yearsSince') return `${n} ${unit}`;
  return `${awayFrom(derived.by, n)}${derived.by === 'daysUntil' ? eventOf(property) : ''}`;
}

/** 这位客户的一类记录，每条都写明满不满足 where。measured 是要合计、平均的那个属性。 */
async function recordsOf({ run, customerId, vocabulary }: Subject, { link, where }: Records, measured: PropertyTerm | null): Promise<TriedRecord[]> {
  const used = [...propertiesIn(where), ...(measured ? [measured] : [])];
  const columns = [...new Set(used.map(baseOf))];
  const customer = `<${DATA_NS}customer/${customerId}>`;
  const rows = await select(run.endpoint, `SELECT ?r ${columns.map((c) => `?${c}`).join(' ')} WHERE {
    ${link.inverseOf ? `?r :${link.inverseOf} ${customer} .` : `${customer} :${link.name} ?r .`}
    ${columns.map((c) => `OPTIONAL { ?r :${c} ?${c} }`).join('\n    ')}
  }`);

  // 所持产品这种指向别的对象的，要知道那个对象是哪一类
  const classes = classesIn(where);
  const kinds = new Map<string, string[]>();
  for (const range of new Set(classes.map((c) => c.property.range!))) {
    for (const { o, k } of await select(run.endpoint, `SELECT ?o ?k WHERE { ?o a :${range} ; a ?k }`)) kinds.set(o!, [...kinds.get(o!) ?? [], shorten(k!)]);
  }
  const kindOf = (row: Row, property: PropertyTerm) => kinds.get(row[property.name] ?? '') ?? [];
  /** 最具体的那一类叫什么。 */
  const mostSpecific = (names: string[]) => names.map((n) => vocabulary.classes.get(n)!).toSorted((a, b) => b.ancestors.length - a.ancestors.length)[0]?.label ?? '不知道是哪一类';

  const conditions = conjuncts(where).map((n) => ({ properties: [...new Set(propertiesIn(n))], judgement: judgementOf(n, run.asOf) }));
  const dated = used.find((p) => p.derived !== null || p.range === 'xsd:date');
  /** 离基准日多远，近的排在前面。 */
  const distanceOf = (raw: Row) => (dated && raw[baseOf(dated)] !== undefined ? Math.abs(elapsed(dated.derived?.by ?? 'daysUntil', raw[baseOf(dated)]!, run.asOf)) : Infinity);
  return rows.map((raw) => {
    const row: Row = { ...raw, ...Object.fromEntries(classes.map((c) => [isColumn(c.property, c.class), String(kindOf(raw, c.property).includes(c.class.name))])) };
    const cells = new Map<string, boolean>(); // 同一个属性判断几次的，写一格，有一次不满足就是不满足
    const add = (properties: PropertyTerm[], met: boolean) => {
      const text = properties.map((p) => (p.kind === 'object' ? mostSpecific(kindOf(raw, p)) : said(p, raw[baseOf(p)], run.asOf, vocabulary))).join('，');
      cells.set(text, (cells.get(text) ?? true) && met);
    };
    for (const { properties, judgement } of conditions) add(properties, judge(judgement, row) === 'met');
    if (measured) add([measured], raw[baseOf(measured)] !== undefined);
    return {
      // 没有值的不参与合计和平均
      record: { counted: [...cells.values()].every(Boolean), cells: [...cells].map(([text, met]) => ({ text, met })) },
      distance: distanceOf(raw),
    };
  }).sort((a, b) => (a.distance === b.distance ? 0 : a.distance - b.distance)).map(({ record }) => record);
}

/** 单客户证据查询取回的一行，和对它的判定。 */
async function askAbout({ run, customerId }: Subject, nodes: Node[]) {
  const { query, judgements } = evidence(nodes, run.asOf);
  const [row] = await select(run.endpoint, query.replaceAll(CUSTOMER_ID, customerId));
  return judgements.map((j) => ({ status: judge(j, row!), shown: show(j, row!, run.asOf) }));
}

/** 只要值，不判断：随便拿 0 去比。 */
const ANY = { op: '>=', value: 0, missing: 'fail' } as const;

export async function tryFunction(subject: Subject, node: Tallied): Promise<Trial> {
  const [[found], records] = await Promise.all([askAbout(subject, [{ kind: 'aggregate', ...node, ...ANY }]), recordsOf(subject, node, node.property)]);
  return { kind: 'value', value: found!.shown, records };
}

/** 换算在客户身上的给一个值，在记录身上的每条记录给一个值。 */
export async function tryDerived(subject: Subject, property: PropertyTerm): Promise<Trial> {
  if (property.domain === 'Customer') {
    const [found] = await askAbout(subject, [{ kind: 'compare', property, ...ANY }]);
    return { kind: 'value', value: found!.shown, records: [] };
  }
  const { classes, properties } = subject.vocabulary;
  const link = [...properties.values()].find((p) => p.domain === 'Customer' && p.range === property.domain)!;
  return { kind: 'records', records: await recordsOf(subject, { link, record: classes.get(property.domain!)!, where: { kind: 'all', items: [] } }, property) };
}

/** 在不在一个客群里由规则说了算，逐条件的实际值是证据查询取的，两边对不上就是出了错。 */
export async function trySegment(subject: Subject, segment: ClassTerm, definition: Node, codes: EnumTerm[]): Promise<Trial> {
  const { run, customerId } = subject;
  const nodes = topLevel(definition);
  const recordsIn = (node: Node): Records[] =>
    node.kind === 'all' || node.kind === 'any' ? node.items.flatMap(recordsIn) : node.kind === 'exists' || node.kind === 'aggregate' ? [node] : [];
  const [members, checked, records] = await Promise.all([
    select(run.endpoint, `SELECT ?c WHERE { VALUES ?c { <${DATA_NS}customer/${customerId}> } ?c a :${segment.name} }`),
    askAbout(subject, nodes.map(inline)),
    Promise.all(nodes.map(async (node) => (await Promise.all(recordsIn(inline(node)).map((r) => recordsOf(subject, r, (r as Partial<Tallied>).property ?? null)))).flat())),
  ]);
  const isMember = members.length > 0;
  if (isMember !== checked.every((c) => c.status === 'met')) throw new Error(`规则和证据对不上：客户 ${customerId} 在不在 ${segment.name}`);
  return { kind: 'member', isMember, conditions: nodes.map((node, i) => ({ text: readback(node, codes), ...checked[i]!, records: records[i]! })) };
}
