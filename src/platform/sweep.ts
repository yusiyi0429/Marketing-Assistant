// 门槛扫描：一个客群的门槛挪到每一处，圈到几位，用到它的活动各能联系几位。
// 每位客户的数取一次，每个活动取两份名单，别的在内存里算，不是每个门槛查一次引擎。约定见实施计划第 12.5 节。
import type { Gate, GateQuote, Sweep } from '../api.ts';
import { DATA_NS } from '../config.ts';
import type { ActiveRun } from '../engine/release.ts';
import type { Compiled, CompiledCampaign } from '../rules/compile.ts';
import { topLevel } from '../rules/generate.ts';
import { renderer } from '../rules/render.ts';
import { hasZero, inline, type Node } from '../rules/tree.ts';
import type { ClassTerm } from '../semantic/vocabulary.ts';
import { customersFrom, select } from '../sparql.ts';
import { gateIn, isWhole, mentionsOf, type Order } from './gate.ts';

// ---------- 条件 ----------

/** 条件里有没有用到这个客群，隔着别的客群也算。 */
export function uses(node: Node, segment: string): boolean {
  if (node.kind === 'all' || node.kind === 'any') return node.items.some((n) => uses(n, segment));
  return node.kind === 'member' && (node.segment.name === segment || uses(node.definition, segment));
}

/** 当成人人都在这个客群里（isIn），或者没有人在，条件还剩什么。一定满足的是真，一定不满足的是假。 */
export function assume(node: Node, segment: string, isIn: boolean): Node | boolean {
  switch (node.kind) {
    case 'all':
    case 'any': {
      const settled = node.kind === 'any'; // 有一条是它，整条就是它
      const items = node.items.map((n) => assume(n, segment, isIn));
      if (items.includes(settled)) return settled;
      const left = items.filter((n) => typeof n !== 'boolean');
      return left.length === 0 ? !settled : left.length === 1 ? left[0]! : { kind: node.kind, items: left };
    }
    case 'member': {
      if (node.segment.name === segment) return isIn !== node.negated;
      if (!uses(node, segment)) return node;
      const definition = assume(node.definition, segment, isIn);
      return typeof definition === 'boolean' ? definition !== node.negated : inline({ ...node, definition });
    }
    default: return node;
  }
}

// ---------- 刻度和人数 ----------

/** 去掉小数相乘带出来的尾巴。 */
export const tidy = (n: number): number => Number(n.toPrecision(12));

/** 最接近的 1、2、5 乘 10 的几次方，照差几倍比。 */
export function roundStep(n: number): number {
  const power = 10 ** Math.floor(Math.log10(n));
  const off = (step: number) => Math.abs(Math.log(step / n));
  return tidy([1, 2, 5, 10].map((k) => k * power).reduce((best, step) => (off(step) < off(best) ? step : best)));
}

/** 一根柱子隔多少：门槛的十分之一凑整。whole 是只会有整数的，例如次数。 */
export const stepOf = (gate: number, whole: boolean): number => (whole ? Math.max(1, roundStep(gate / 10)) : roundStep(gate / 10));

/** 从 4 根柱子到 24 根，整数的从第 1 根起。一根柱子通常分五格，现在的门槛落不到格子上就分细一些，再不行就整个挪一点。 */
export function gridOf(gate: number, whole: boolean): { step: number; gates: number[] } {
  const step = stepOf(gate, whole);
  const choices = [5, 10, 20, 25, 50].map((n) => tidy(step / n)).filter((every) => !whole || Number.isInteger(every));
  if (choices.length === 0) choices.push(1);
  const fits = (every: number) => Number.isInteger(tidy(gate / every));
  const every = choices.find(fits) ?? choices[0]!;
  const shift = fits(every) ? 0 : tidy(gate % every);
  const first = Math.min((whole ? step : 4 * step) + shift, gate);
  const count = Math.round((24 * step + shift - first) / every) + 1;
  return { step, gates: Array.from({ length: count }, (_, i) => tidy(first + i * every)) };
}

/** 一组数里有几个过得了门槛。排一次序，每个门槛二分着找。 */
function passing(op: Order, values: number[]): (gate: number) => number {
  const sorted = Float64Array.from(values).sort();
  /** 排在门槛前面的有几个，isIncluded 是正好相等的算不算。 */
  const before = (gate: number, isIncluded: boolean) => {
    let [low, high] = [0, sorted.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (sorted[middle]! < gate || (isIncluded && sorted[middle] === gate)) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  return {
    '>=': (gate: number) => sorted.length - before(gate, false), '>': (gate: number) => sorted.length - before(gate, true),
    '<=': (gate: number) => before(gate, true), '<': (gate: number) => before(gate, false),
  }[op];
}

/** 一个活动能联系谁：inside 是人人都在这个客群里时，outside 是没有人在时。 */
export type Reach = { inside: string[]; outside: string[] };

/** values 是满足客群其余条件的客户和他们的数，不在里面的怎么挪都进不了客群。 */
export function pointsOf(op: Order, gates: number[], values: Map<string, number>, lists: Reach[]): Sweep['points'] {
  const among = (ids: string[]) => passing(op, ids.flatMap((id) => values.get(id) ?? []));
  const everyone = passing(op, [...values.values()]);
  const counts = lists.map(({ inside, outside }) => {
    const [members, others] = [among(inside), among(outside)];
    return (gate: number) => members(gate) + outside.length - others(gate);
  });
  return gates.map((value) => ({ value, count: everyone(value), contactable: counts.map((count) => count(value)) }));
}

// ---------- 活动文档里的说法 ----------

/** 活动口径里引用这个客群的那几条，原句里说到这个门槛的那一小句。 */
export function quotesOf({ campaigns }: Pick<Compiled, 'campaigns'>, segment: string, gate: Gate): GateQuote[] {
  return campaigns.flatMap(({ campaign: { name, label }, rule: { when }, eligibility }) => {
    const nodes = (eligibility as Extract<Node, { items: Node[] }>).items;
    return ('all' in when ? when.all : when.any).flatMap(({ quote = '' }, i) => (uses(nodes[i]!, segment) ? quote.split(/[，。；！？]/) : []))
      .filter((text) => mentionsOf(text, gate).length > 0).map((text) => ({ campaign: name, label, text: text.trim() }));
  });
}

// ---------- 查引擎 ----------

/** 满足客群其余条件的客户，和他们的数。没有记录时计数和合计是 0；平均、最小、最大没有这个数，人不在里面。 */
export async function valuesIn(run: ActiveRun, definition: Node): Promise<Map<string, number>> {
  const { node, rest } = gateIn(definition)!;
  const { clause, tally } = renderer(run.asOf);
  const { select: rows, result } = tally(node, '?c');
  const found = await select(run.endpoint, `SELECT ?c ${result} WHERE { ?c a :Customer . ${rest.map((n) => clause(n, '?c')).join(' ')} ${hasZero(node) ? 'OPTIONAL ' : ''}{ ${rows} } }`);
  return new Map(found.map((row) => [row.c!.slice(`${DATA_NS}customer/`.length), Number(row[result.slice(1)] ?? 0)]));
}

async function reachOf(run: ActiveRun, { campaign, eligibility, policies }: CompiledCampaign, segment: string): Promise<Reach> {
  const isInEffect = run.campaigns.some((c) => c.campaign === campaign.name && c.inEffect); // 不在生效期的，谁也不会联系
  const conditions: Node = { kind: 'all', items: [eligibility, ...policies.map((p) => p.admission)] };
  const meeting = async (isIn: boolean) => {
    const left = assume(conditions, segment, isIn);
    if (!isInEffect || left === false) return [];
    const { clause } = renderer(run.asOf);
    return customersFrom(run.endpoint, `SELECT DISTINCT ?c WHERE { ?c a :Customer . ${left === true ? '' : topLevel(left).map((n) => clause(n, '?c')).join(' ')} }`);
  };
  const [inside, outside] = await Promise.all([meeting(true), meeting(false)]);
  return { inside, outside };
}

export async function sweepOf(run: ActiveRun, compiled: Compiled, { segment, definition }: { segment: ClassTerm; definition: Node }, gate: Gate): Promise<Sweep> {
  const { node } = gateIn(definition)!;
  const users = compiled.campaigns.filter((c) => [c.eligibility, ...c.policies.map((p) => p.admission)].some((n) => uses(n, segment.name)));
  const [values, ...lists] = await Promise.all([valuesIn(run, definition), ...users.map((c) => reachOf(run, c, segment.name))]);
  const { step, gates } = gridOf(gate.value, isWhole(node));
  return {
    ...gate, segment: segment.name, label: segment.label, campaigns: users.map(({ campaign: { name, label } }) => ({ name, label })),
    step, points: pointsOf(node.op, gates, values, lists), quotes: quotesOf(compiled, segment.name, gate),
  };
}
