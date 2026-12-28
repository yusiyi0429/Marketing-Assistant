// 基准日折算：派生属性（周岁、天数、整月数）上的条件，折成基础属性上的日期比较。折算表见实施计划第 8.3 节。
import { addDays, addYears, daysBetween, firstOfMonth, monthsBetween, yearsBetween } from '../dates.ts';
import type { Derivation, PropertyTerm } from '../semantic/vocabulary.ts';
import type { Scalar } from './schema.ts';
import type { NodeOp } from './tree.ts';

/** 折算之后的判断，对着取回的原始值。清单里存的也是它。 */
export type Test =
  | { op: '=' | '!=' | '<' | '<=' | '>' | '>='; value: Scalar }
  | { op: 'in' | 'not_in'; value: Scalar[] }
  | { all: Test[] }
  | { any: Test[] };

/** 除了“距将来某天的天数”，都是日期越晚数越小。 */
export const isReversed = (property: PropertyTerm): boolean => property.derived !== null && property.derived.by !== 'daysUntil';

const DATE_AT: Record<Exclude<Derivation, 'yearsSince'>, (asOf: string, n: number) => string> = {
  daysUntil: (asOf, n) => addDays(asOf, n),
  daysSince: (asOf, n) => addDays(asOf, -n),
  monthsSince: (asOf, n) => firstOfMonth(asOf, -n),
};
const REVERSED = { '=': '=', '!=': '!=', '<': '>', '<=': '>=', '>': '<', '>=': '<=' } as const;

export function fold(derived: PropertyTerm['derived'], op: NodeOp, value: Scalar | Scalar[], asOf: string): Test {
  const at = (o: NodeOp, v: Scalar | Scalar[]) => fold(derived, o, v, asOf);

  // 区间拆成两头，后面只剩和单个数比较，以及 in
  if (op === 'between' || op === 'not_between') {
    const [low, high] = value as [Scalar, Scalar];
    return op === 'between' ? { all: [at('>=', low), at('<=', high)] } : { any: [at('<', low), at('>', high)] };
  }
  if (op === 'in' || op === 'not_in') {
    const values = value as Scalar[];
    if (derived?.by === 'yearsSince') return op === 'in' ? { any: values.map((v) => at('=', v)) } : { all: values.map((v) => at('!=', v)) };
    const by = derived?.by;
    return { op, value: by ? values.map((v) => DATE_AT[by](asOf, v as number)) : values };
  }
  if (derived === null) return { op, value: value as Scalar };

  const n = value as number;
  if (derived.by !== 'yearsSince') return { op: derived.by === 'daysUntil' ? op : REVERSED[op], value: DATE_AT[derived.by](asOf, n) };
  // 一个周岁对应一整年的出生日期，不是一天，所以只有“满”和“不满”能直接折算，其余都化成这两种
  switch (op) {
    case '>=': return { op: '<=', value: addYears(asOf, -n) };
    case '<': return { op: '>', value: addYears(asOf, -n) };
    case '>': return at('>=', n + 1);
    case '<=': return at('<', n + 1);
    case '=': return at('between', [n, n]);
    case '!=': return at('not_between', [n, n]);
  }
}

/** 折算的反方向：由日期算出周岁、天数、整月数。只用来显示，判定一律用折算后的门槛。 */
export function elapsed(by: Derivation, date: string, asOf: string): number {
  switch (by) {
    case 'yearsSince': return yearsBetween(date, asOf);
    case 'daysSince': return daysBetween(date, asOf);
    case 'daysUntil': return daysBetween(asOf, date);
    case 'monthsSince': return monthsBetween(date, asOf);
  }
}

/** 一个取回的值满不满足。日期按 YYYY-MM-DD 字符串比，先后正好就是日期的先后。 */
export function holds(test: Test, actual: Scalar): boolean {
  if ('all' in test) return test.all.every((t) => holds(t, actual));
  if ('any' in test) return test.any.some((t) => holds(t, actual));
  switch (test.op) {
    case '=': return actual === test.value;
    case '!=': return actual !== test.value;
    case '<': return actual < test.value;
    case '<=': return actual <= test.value;
    case '>': return actual > test.value;
    case '>=': return actual >= test.value;
    case 'in': return test.value.includes(actual);
    case 'not_in': return !test.value.includes(actual);
  }
}
