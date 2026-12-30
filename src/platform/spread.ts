// 分布：一个函数给全部客户各算一遍，或者一种换算给全部记录各算一遍，按值分组。
// 客户的值由 Ontop 算，取数的那一段和规则里的是同一段（render.ts 的 tally）。
import type { Spread } from '../api.ts';
import type { ActiveRun } from '../engine/release.ts';
import { elapsed, fold, holds } from '../rules/fold.ts';
import { awayFrom, formatNumber, FUNCTIONS, readback, spaced, timeWindow } from '../rules/readback.ts';
import { renderer } from '../rules/render.ts';
import type { Scalar } from '../rules/schema.ts';
import { conjuncts, hasZero, type Aggregated, type Compare, type Tallied } from '../rules/tree.ts';
import type { Derivation, EnumTerm, PropertyTerm } from '../semantic/vocabulary.ts';
import { select } from '../sparql.ts';

/** 一组：不小于 from、小于 to。最后一组没有 to。 */
export type Bin = { from: number; to: number | null; count: number };

/** 个数少的一个一组，多了合起来。 */
const COUNTS = [0, 1, 2, 3, 4, 5, 10, 20, 50, 100];
/** 金额最小的一格。记到分，平均几个月的会更细，比它小的不会有。 */
const STEP = 0.0001;
/** 金额差得远，一组一个台阶。没有的单独一组。 */
const AMOUNTS = [0, STEP, 1_000, 5_000, 10_000, 50_000, 100_000, 500_000, 1_000_000, 5_000_000, 10_000_000];

/** 门槛，值已经换成和分组同一种数。 */
type Compared = { op: Aggregated['op']; value: number | number[] };

/** 门槛把数分成两边，边在哪里。step 是最小的一格。 */
function edgesOf({ op, value }: Compared, step: number): number[] {
  const values = [value].flat();
  if (op === '>=' || op === '<') return values;
  if (op === '>' || op === '<=') return values.map((v) => v + step);
  if (op === 'between' || op === 'not_between') return [values[0]!, values[1]! + step];
  return values.flatMap((v) => [v, v + step]);
}
const ascending = (numbers: number[]) => [...new Set(numbers)].sort((a, b) => a - b);

/** 去掉两头空着的组，零那一组留着。 */
function trimmed(bins: Bin[]): Bin[] {
  const filled = bins.map((b, i) => (b.count > 0 || b.from === 0 ? i : -1)).filter((i) => i >= 0);
  return bins.slice(filled[0] ?? 0, (filled.at(-1) ?? -1) + 1);
}

/** 差得不远的数，等宽分成不超过十组。 */
export function evenBins(values: [value: number, count: number][], cuts: number[] = []): Bin[] {
  if (values.length === 0) return [];
  const [low, high] = [Math.min(...values.map(([v]) => v)), Math.max(...values.map(([v]) => v))];
  const width = [1, 2, 5].flatMap((n) => [0, 1, 2, 3, 4, 5].map((e) => n * 10 ** e)).sort((a, b) => a - b).find((n) => Math.floor(high / n) - Math.floor(low / n) < 10)!;
  const first = Math.floor(low / width) * width;
  const edges = ascending([...Array.from({ length: Math.floor((high - first) / width) + 2 }, (_, i) => first + i * width), ...cuts.filter((c) => c > low && c <= high)]);
  return edges.slice(0, -1).map((from, i) => {
    const to = edges[i + 1]!;
    return { from, to, count: values.reduce((sum, [v, n]) => (v >= from && v < to ? sum + n : sum), 0) };
  });
}

/** 整得了的才说成几万，不然和旁边一组看着一样。 */
const short = (n: number) => { const cents = Math.round(n * 100); return cents >= 1_000_000 && cents % 10_000 === 0 ? `${formatNumber(cents / 1_000_000)}万` : formatNumber(cents / 100); };

export function labelOf({ from, to }: Bin, unit: string | null, isWhole: boolean, by: Derivation = 'daysUntil'): string {
  const tail = unit ?? '';
  // 负数在基准日的另一头：离某天还有几天的，那天已经过了；过了几天的，那天还没有到
  if (from < 0) {
    const flipped = labelOf({ from: 1 - to!, to: 1 - from, count: 0 }, unit, isWhole);
    return by === 'daysUntil' ? `已过 ${flipped}` : `${flipped}后`;
  }
  if (isWhole) return spaced(to === null ? `${formatNumber(from)}${tail}以上` : to - from === 1 ? `${formatNumber(from)}${tail}` : `${formatNumber(from)}至${formatNumber(to - 1)}${tail}`);
  if (to === null) return spaced(`${short(from)}${tail}以上`);
  if (to - from < 2 * STEP) return spaced(`${short(from)}${tail}`); // 正好等于门槛的单独一组
  return spaced(from === STEP ? `不到${short(to)}${tail}` : `${short(from)}至${short(to)}${tail}`);
}

/** 拿这个函数比的一处。counted 说这个值的客户算不算在“count 人”里，say 说这些人怎么了。 */
export type Threshold = { who: string; say: (names: string) => string; counted: (value: number) => boolean };

/** 门槛画在哪里。算在内的连着的几组是一段，一段的两头，到了图边上的不画。同一条线、同一边、说法一样的写在一起。 */
export function cutsOf(bins: Bin[], thresholds: Threshold[]): Spread['cuts'] {
  const cuts = new Map<string, Omit<Spread['cuts'][number], 'text'> & { names: string[]; say: Threshold['say'] }>();
  for (const { who, say, counted } of thresholds) {
    const inside = bins.map((b) => counted(b.from));
    for (let start = inside.indexOf(true); start >= 0; start = inside.indexOf(true, start)) {
      const past = inside.indexOf(false, start);
      const end = past < 0 ? bins.length : past;
      const count = bins.slice(start, end).reduce((sum, b) => sum + b.count, 0);
      for (const cut of [{ before: start, side: 'below', count } as const, { before: end, side: 'above', count } as const]) {
        if (cut.before === 0 || cut.before === bins.length) continue;
        const key = [cut.before, cut.side, count, say('')].join();
        const same = cuts.get(key);
        if (same) same.names.push(who);
        else cuts.set(key, { ...cut, names: [who], say });
      }
      start = end;
    }
  }
  return [...cuts.values()].map(({ names, say, ...cut }) => ({ ...cut, text: say(names.join('、')) })).sort((a, b) => a.before - b.before || (a.side === 'above' ? -1 : 1));
}

export const HOW: Record<Derivation, string> = { yearsSince: '到基准日满几年', daysSince: '到基准日过了几天', daysUntil: '离基准日还有几天', monthsSince: '离基准日几个月' };

/** 按日期分组的条数。没有日期的那一行没有 value。 */
function overDates(rows: { value?: string; n: string }[], by: Derivation, unit: string | null, asOf: string, cuts: number[] = []) {
  const dated = rows.filter((r) => r.value !== undefined);
  const missing = rows.filter((r) => r.value === undefined).reduce((sum, r) => sum + Number(r.n), 0);
  return { bins: evenBins(dated.map((r) => [elapsed(by, r.value!, asOf), Number(r.n)]), cuts), missing, label: (b: Bin) => labelOf(b, unit, true, by) };
}

/** 时间窗伸到了库里最早的一条记录之前，说明最早的一条在什么时候。 */
async function oldestOf(run: ActiveRun, { record, where }: Tallied): Promise<string | null> {
  const window = conjuncts(where).find((n): n is Compare => n.kind === 'compare' && timeWindow(n) !== null);
  if (!window) return null;
  const { by, from } = window.property.derived!;
  const [row] = await select(run.endpoint, `SELECT (MIN(?date) AS ?first) WHERE { ?r a :${record.name} ; :${from} ?date }`);
  if (row?.first === undefined || by === 'yearsSince') return null;
  const oldest = elapsed(by, row.first, run.asOf);
  const reach = Math.max(...[window.value].flat() as number[]) - (window.op === '<' ? 1 : 0);
  return reach > oldest ? spaced(`库里最早的${record.label}在${awayFrom(by, oldest)}`) : null;
}

/** 口径里拿函数比的一处。blocks 是策略：不满足的那些人被挡住。 */
export type Use = Omit<Threshold, 'counted'> & { node: Aggregated; blocks: boolean };

/** 一个函数在全部客户里的分布。 */
export async function functionSpread(run: ActiveRun, node: Tallied, codes: EnumTerm[], uses: Use[]): Promise<Spread> {
  const { fn, property, record, where } = node;
  // 算出来是日期的，换成离基准日几天再分组，门槛也一样
  const isDate = property?.range === 'xsd:date';
  const by = property?.derived?.by ?? (isDate ? 'daysUntil' : null);
  const isWhole = by !== null || fn === 'count' || property?.range === 'xsd:integer';
  const unit = isDate ? '天' : property ? property.unit : record.unit;
  const inNumber = (v: Scalar) => (isDate ? elapsed('daysUntil', v as string, run.asOf) : v as number);
  const thresholds = uses.map(({ node: { op, value }, ...use }) => ({ ...use, op, value: Array.isArray(value) ? value.map(inNumber) : inNumber(value) }));
  const lines = thresholds.flatMap((t) => edgesOf(t, isWhole ? 1 : STEP));
  const { select: rows, result } = renderer(run.asOf).tally(node, '?c');
  const everyone = `?c a :Customer . OPTIONAL { ${rows} }`;

  let found: { bins: Bin[]; missing: number; label: (b: Bin) => string };
  if (by !== null) {
    const dates = await select(run.endpoint, `SELECT ?value (COUNT(?c) AS ?n) WHERE { ${everyone} BIND(${result} AS ?value) } GROUP BY ?value`);
    found = overDates(dates as { value?: string; n: string }[], by, unit, run.asOf, lines);
  } else {
    const edges = ascending([...(isWhole ? COUNTS : AMOUNTS), ...lines]);
    const value = hasZero(node) ? `COALESCE(${result}, 0)` : result;
    const bin = edges.slice(1).reduceRight((rest, edge, i) => `IF(${value} < ${edge}, ${i}, ${rest})`, String(edges.length - 1));
    const groups = await select(run.endpoint, `SELECT ?bin (COUNT(?c) AS ?n) WHERE { ${everyone} BIND(${bin} AS ?bin) } GROUP BY ?bin`);
    const counts = new Map(groups.map((g) => [g.bin === undefined ? null : Number(g.bin), Number(g.n)]));
    found = {
      bins: trimmed(edges.map((from, i) => ({ from, to: edges[i + 1] ?? null, count: counts.get(i) ?? 0 }))),
      missing: counts.get(null) ?? 0, label: (b) => labelOf(b, unit, isWhole),
    };
  }
  const { bins, missing, label } = found;
  return {
    steps: [
      record.label, ...conjuncts(where).map((n) => (n.kind === 'compare' ? timeWindow(n) : null) ?? readback(n, codes)),
      fn === 'count' ? `有几${record.unit ?? '条'}` : `${property!.label}${FUNCTIONS[fn]}`, ...(isDate ? [HOW.daysUntil] : []),
    ],
    total: bins.reduce((sum, b) => sum + b.count, missing), missing, oldest: await oldestOf(run, node),
    bins: bins.map((b) => ({ label: label(b), count: b.count })),
    cuts: cutsOf(bins, thresholds.map(({ who, say, blocks, op, value }) => ({ who, say, counted: (v) => holds(fold(null, op, value, run.asOf), v) !== blocks }))),
  };
}

/** 一种换算在全部记录里的分布。base 是换算之前的属性。 */
export async function derivedSpread(run: ActiveRun, property: PropertyTerm, base: PropertyTerm): Promise<Spread> {
  const { by } = property.derived!;
  const rows = await select(run.endpoint, `SELECT ?value (COUNT(?x) AS ?n) WHERE { ?x a :${property.domain} . OPTIONAL { ?x :${base.name} ?value } } GROUP BY ?value`);
  const { bins, missing, label } = overDates(rows as { value?: string; n: string }[], by, property.unit, run.asOf);
  return { steps: [base.label, HOW[by]], total: bins.reduce((sum, b) => sum + b.count, missing), missing, oldest: null, bins: bins.map((b) => ({ label: label(b), count: b.count })), cuts: [] };
}
