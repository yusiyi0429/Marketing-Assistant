// 客群的门槛：打的数对不对得上，图上的柱子和刻度摆在哪里。见实施计划第 12.5 节的“改口径”。
import type { Gate, Sweep } from '../../../src/api.ts';

type Scale = Pick<Gate, 'scale' | 'unit'>;
/** 口径里写的数说成人话：500000 → 50 万元。 */
export const inUnit = (value: number, { scale }: Scale): string => String(value / scale);
/** 单位说短一点：万元 → 万。 */
export const shortOf = ({ unit }: Scale): string => unit.replace(/(?<=.)元$/, '');

/** 相邻两处门槛隔多少。 */
const gapOf = ({ points }: Sweep): number => (points.length > 1 ? points[1]!.value - points[0]!.value : 0);

/** 打的数对应哪一处门槛。对不上的写明为什么，空着的还没有打完，不说。 */
export function gateIn(text: string, sweep: Sweep): { value: number } | { value: null; why: string | null } {
  if (text.trim() === '') return { value: null, why: null };
  const { points, unit } = sweep;
  const [low, high] = [points[0]!.value, points.at(-1)!.value];
  const wanted = Number(text) * sweep.scale;
  const point = points.find((p) => Math.abs(p.value - wanted) < gapOf(sweep) / 1000);
  if (point) return { value: point.value };
  return { value: null, why: wanted >= low && wanted <= high ? `人数每 ${inUnit(gapOf(sweep), sweep)} ${unit}算一档` : `人数只算了 ${inUnit(low, sweep)} 到 ${inUnit(high, sweep)} ${unit}` };
}

/**
 * 柱子隔 step 一根，从原来的门槛往两边数，所以它总有一根。at 是在图上从左数百分之几，正在中间的那一点。
 * 每隔四根写一个刻度，能写整的就写整的，例如 20、40、60。原来的门槛总要写，挨着它的让开。
 */
export function barsOf(sweep: Sweep): { bars: { value: number; count: number; hasLabel: boolean }[]; at: (value: number) => number } {
  const { points, step, value: now } = sweep;
  const each = Math.max(1, Math.round(step / gapOf(sweep)));
  const middle = points.findIndex((p) => p.value === now);
  const bars = points.filter((_, i) => (i - middle) % each === 0);
  const old = bars.findIndex((b) => b.value === now);
  const isRound = ({ value }: { value: number }) => Math.abs(value / (4 * step) - Math.round(value / (4 * step))) < 1e-6; // 小数除不尽
  const hasRound = bars.some(isRound);
  return {
    bars: bars.map((b, i) => ({ value: b.value, count: b.count, hasLabel: i === old || (hasRound ? isRound(b) && Math.abs(i - old) > 1 : (i - old) % 4 === 0) })),
    at: (value) => (((value - bars[0]!.value) / step + 0.5) / bars.length) * 100,
  };
}
