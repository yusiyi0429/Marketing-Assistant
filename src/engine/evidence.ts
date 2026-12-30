// 逐条件判定：拿证据查询取回的一行，和清单里折算好的门槛比。只算数，不查询。
import { elapsed, holds, type Test } from '../rules/fold.ts';
import type { Judgement, Leaf } from '../rules/generate.ts';
import { awayFrom, formatNumber } from '../rules/readback.ts';
import type { Scalar } from '../rules/schema.ts';
import type { Row } from '../sparql.ts';

/** 满足、不满足、缺数据。缺数据不算适合。 */
export type Status = 'met' | 'not_met' | 'no_data';

/** 取回的都是字符串，按门槛的类型换。 */
function typed(raw: string, test: Test): Scalar {
  if ('all' in test) return typed(raw, test.all[0]!);
  if ('any' in test) return typed(raw, test.any[0]!);
  const sample = Array.isArray(test.value) ? test.value[0] : test.value;
  return typeof sample === 'number' ? Number(raw) : typeof sample === 'boolean' ? raw === 'true' : raw;
}

const isEmpty = (leaf: Leaf, row: Row) => row[leaf.column] === undefined || (leaf.countColumn !== undefined && Number(row[leaf.countColumn]) === 0);

/** 有一个是 decisive 就是它；否则有缺数据的就说不准；都没有才是另一边。 */
const combine = (statuses: Status[], decisive: Status, otherwise: Status): Status =>
  statuses.includes(decisive) ? decisive : statuses.includes('no_data') ? 'no_data' : otherwise;

export function judge(j: Judgement, row: Row): Status {
  if ('all' in j) return combine(j.all.map((k) => judge(k, row)), 'not_met', 'met');
  if ('any' in j) return combine(j.any.map((k) => judge(k, row)), 'met', 'not_met');
  if (isEmpty(j, row)) return j.missing === 'pass' ? 'met' : 'no_data';
  return holds(j.test, typed(row[j.column]!, j.test)) ? 'met' : 'not_met';
}

const leaves = (j: Judgement): Leaf[] => ('all' in j ? j.all.flatMap(leaves) : 'any' in j ? j.any.flatMap(leaves) : [j]);

/** 展示值，例如“57 周岁”“1 笔，最近一笔 10 天后到期”。只有折算后的数，不带出生日期、到期日这些原始值。取不到值时是 null。 */
export function show(j: Judgement, row: Row, asOf: string): string | null {
  const parts = leaves(j).map((leaf) => ({ label: leaf.label, value: isEmpty(leaf, row) ? null : showLeaf(leaf, row, asOf) }));
  if (parts.length === 1) return parts[0]!.value;
  return parts.map(({ label, value }) => `${label} ${value ?? '缺数据'}`).join('；');
}

function showLeaf({ column, label, unit, by, nearest }: Leaf, row: Row, asOf: string): string {
  const raw = row[column]!;
  if (raw === 'true' || raw === 'false') return `${raw === 'true' ? '' : '未'}${label}`;
  if (by === null && /^\d{4}-\d{2}-\d{2}$/.test(raw)) return awayFrom('daysUntil', elapsed('daysUntil', raw, asOf)); // 条件直接拿日期比的
  const value = `${formatNumber(by === null ? Number(raw) : elapsed(by, raw, asOf))}${unit === null ? '' : ` ${unit}`}`;
  const date = nearest && row[nearest.column];
  if (!date || nearest.by === 'monthsSince') return value;
  const days = elapsed(nearest.by, date, asOf);
  const when = days === 0 ? '今天' : nearest.by === 'daysUntil' ? ` ${days} 天后` : ` ${days} 天前`;
  return `${value}，最近一${unit}${when}${nearest.event}`;
}
