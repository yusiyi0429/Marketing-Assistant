import { describe, expect, test } from 'vitest';
import { elapsed, fold, holds, type Test } from '../../src/rules/fold.ts';
import type { NodeOp } from '../../src/rules/tree.ts';
import type { Derivation, PropertyTerm } from '../../src/semantic/vocabulary.ts';

const AS_OF = '2026-12-28';
const derived = (by: Derivation): PropertyTerm['derived'] => ({ from: 'someDate', by });

test('实施计划第 8.3 节的折算表', () => {
  const table: [Derivation, NodeOp, number | number[], Test][] = [
    ['yearsSince', '>=', 55, { op: '<=', value: '1971-12-28' }],
    ['yearsSince', '<', 55, { op: '>', value: '1971-12-28' }],
    ['yearsSince', '>', 55, { op: '<=', value: '1970-12-28' }],
    ['yearsSince', '<=', 55, { op: '>', value: '1970-12-28' }],
    ['yearsSince', 'between', [45, 59], { all: [{ op: '<=', value: '1981-12-28' }, { op: '>', value: '1966-12-28' }] }],
    ['daysUntil', 'between', [0, 30], { all: [{ op: '>=', value: '2026-12-28' }, { op: '<=', value: '2027-01-27' }] }],
    ['daysSince', '<', 30, { op: '>', value: '2026-11-28' }],
    ['daysSince', '>=', 30, { op: '<=', value: '2026-11-28' }],
    ['monthsSince', 'between', [1, 3], { all: [{ op: '<=', value: '2026-11-01' }, { op: '>=', value: '2026-09-01' }] }],
  ];
  for (const [by, op, value, expected] of table) expect(fold(derived(by), op, value, AS_OF), `${by} ${op} ${value}`).toEqual(expected);
});

test('基准日是 2 月 29 日，往前推到平年时取 2 月 28 日', () => {
  expect(fold(derived('yearsSince'), '>=', 55, '2028-02-29')).toEqual({ op: '<=', value: '1973-02-28' });
  expect(fold(derived('yearsSince'), '>=', 56, '2028-02-29')).toEqual({ op: '<=', value: '1972-02-29' });
});

// ---------- 随机比对：折算之后判断日期，和先算出周岁、天数、月数再直接比，结果必须相同 ----------

/** 照定义数出来，不用 src/dates.ts。2 月 29 日出生的，平年里 Date.UTC 会顺延到 3 月 1 日，正好是满周岁的那天。 */
function count(by: Derivation, date: string, asOf: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const [ay, am, ad] = asOf.split('-').map(Number) as [number, number, number];
  const now = Date.UTC(ay, am - 1, ad);
  if (by === 'monthsSince') return (ay - y) * 12 + (am - m);
  const then = Date.UTC(y, m - 1, d);
  if (by !== 'yearsSince') return (by === 'daysSince' ? now - then : then - now) / 86_400_000;
  let years = 0;
  while (Date.UTC(y + years + 1, m - 1, d) <= now) years++;
  return years;
}

function compare(op: NodeOp, actual: number, value: number | number[]): boolean {
  const [a, b] = Array.isArray(value) ? value : [];
  switch (op) {
    case '=': return actual === value;
    case '!=': return actual !== value;
    case '<': return actual < (value as number);
    case '<=': return actual <= (value as number);
    case '>': return actual > (value as number);
    case '>=': return actual >= (value as number);
    case 'between': return a! <= actual && actual <= b!;
    case 'not_between': return !(a! <= actual && actual <= b!);
    case 'in': return (value as number[]).includes(actual);
    case 'not_in': return !(value as number[]).includes(actual);
  }
}

describe('随机取日期和基准日，折算前后的判定相同', () => {
  // 固定种子，每次跑的都是同样的日期
  let state = 20261228;
  const random = (n: number) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((state / 0x80000000) * n);
  };
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const from = Date.UTC(1940, 0, 1);
  /** 一半随机，一半落在最容易算错的日子上。 */
  const anyDate = (years: number) => {
    const y = 1940 + random(years);
    const tricky = [[1, 28], [1, 29], [2, 1], [11, 31], [0, 1], [0, 31]][random(6)]!;
    return random(2) === 0 ? iso(from + random(years * 365) * 86_400_000) : iso(Date.UTC(y, tricky[0]!, tricky[1]));
  };
  const OPS: NodeOp[] = ['=', '!=', '<', '<=', '>', '>=', 'between', 'not_between', 'in', 'not_in'];

  test.each<Derivation>(['yearsSince', 'daysSince', 'daysUntil', 'monthsSince'])('%s', (by) => {
    for (let i = 0; i < 20_000; i++) {
      const asOf = anyDate(100);
      // 月份存的是当月 1 日；算周岁的日期不会晚于基准日
      let date = anyDate(100);
      if (by === 'monthsSince') date = `${date.slice(0, 7)}-01`;
      if (by === 'yearsSince' && date > asOf) continue;
      const actual = count(by, date, asOf);
      expect(elapsed(by, date, asOf), `${by} ${date} ${asOf}`).toBe(actual);
      // 门槛取在实际值附近，否则几乎总是一边倒
      const near = () => actual + random(5) - 2;
      const op = OPS[random(OPS.length)]!;
      const value = op.endsWith('between') ? [near(), near()].sort((a, b) => a - b) : op.endsWith('in') ? [near(), near()] : near();
      if (by === 'yearsSince' && [value].flat().some((v) => v < 0)) continue;
      const folded = holds(fold(derived(by), op, value, asOf), date);
      if (folded !== compare(op, actual, value)) throw new Error(`${by} ${op} ${JSON.stringify(value)}，日期 ${date}，基准日 ${asOf}，实际 ${actual}，折算后判定 ${folded}`);
    }
  });
});
