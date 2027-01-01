// 客户来问的时间轴和首页的到期刻度怎么折算。
import { expect, test } from 'vitest';
import { scaleOf, sideOf } from '../../web/src/scale.ts';

const names = (furthest: number) => scaleOf(furthest).ticks.map((t) => t.name);

test('时间轴：一格一样宽，格子里按天数折算', () => {
  const { ticks, at } = scaleOf(182);
  expect(ticks.map((t) => t.name)).toEqual(['今天', '1 个月', '3 个月', '半年', '1 年', '2 年', '3 年']);
  const gaps = ticks.slice(1).map((t, i) => t.at - ticks[i]!.at);
  for (const gap of gaps) expect(gap).toBeCloseTo(100 / 6);
  expect([0, 30, 90, 180, 365, 730, 1095].map((days, i) => at(days) - ticks[i]!.at)).toEqual(Array(7).fill(expect.closeTo(0)));
  expect(at(15)).toBeCloseTo(100 / 12);
  expect(at(60)).toBeCloseTo(25);
});

test('时间轴：3 年以后才多一格 5 年，碰上闰日的 3 年不算；更久的顶到头', () => {
  expect([1095, 1096].map((days) => names(days).at(-1))).toEqual(['3 年', '3 年']);
  expect(scaleOf(1096).at(1096)).toBe(100);
  expect(names(1097).at(-1)).toBe('5 年');
  const { at } = scaleOf(1825);
  expect(at(1095)).toBeCloseTo((6 / 7) * 100);
  expect([1825, 1826, 9999].map(at)).toEqual([100, 100, 100].map((n) => expect.closeTo(n)));
});

test('时间轴：要用的日子在 3 年或以后，后面留一格，看得出谁赶不上', () => {
  expect(scaleOf(0, 1094).ticks.at(-1)!.name).toBe('3 年');
  const { ticks, at } = scaleOf(0, 1096);
  expect(ticks.at(-1)!.name).toBe('5 年');
  expect(at(1157)).toBeGreaterThan(at(1096));
});

test('时间轴：越晚越靠右', () => {
  const { at } = scaleOf(1825);
  const places = Array.from({ length: 1826 }, (_, days) => at(days));
  expect(places.every((place, i) => i === 0 || place > places[i - 1]!)).toBe(true);
});

test('到期的方块：面积和金额成正比，两头封住', () => {
  expect([102_000, 76_000, 33_000, 12_000, 368_000].map(sideOf)).toEqual([14, 12, 8, 5, 26]);
  expect([500, 9_000, 5_000_000].map(sideOf)).toEqual([5, 5, 28]);
});
