import { describe, expect, test } from 'vitest';
import { addDays, addMonths, addSpan, addYears, assertDate, firstOfMonth, SPAN } from '../../src/dates.ts';

describe('日期加减', () => {
  test('逐日往后数 400 年，和 JavaScript 的 UTC 日期一致', () => {
    // 400 年是公历的一个完整周期，闰年规则的每种情况都会遇到
    let date = '1800-01-01';
    const start = Date.UTC(1800, 0, 1);
    for (let i = 0; i < 146_097; i++) {
      const expected = new Date(start + i * 86_400_000).toISOString().slice(0, 10);
      if (date !== expected) throw new Error(`第 ${i} 天：得到 ${date}，应为 ${expected}`);
      date = addDays(date, 1);
    }
    expect(date).toBe('2200-01-01');
  });

  test('往前减，跨月、跨年、跨闰日', () => {
    expect(addDays('2026-12-28', -30)).toBe('2026-11-28');
    expect(addDays('2027-01-05', -10)).toBe('2026-12-26');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
  });

  test('减整年：2 月 29 日落到平年时取 2 月 28 日', () => {
    expect(addYears('2026-12-28', -55)).toBe('1971-12-28');
    expect(addYears('2028-02-29', -55)).toBe('1973-02-28');
    expect(addYears('2028-02-29', -56)).toBe('1972-02-29');
    expect(addYears('2000-02-29', -100)).toBe('1900-02-28');
  });

  test('所在月的 1 日，加减整月', () => {
    expect(firstOfMonth('2026-12-28')).toBe('2026-12-01');
    expect(firstOfMonth('2026-12-28', -3)).toBe('2026-09-01');
    expect(firstOfMonth('2026-02-15', -2)).toBe('2025-12-01');
    expect(firstOfMonth('2026-12-28', 1)).toBe('2027-01-01');
  });

  test('加整月，那个月没有这一天的取月底', () => {
    expect(addMonths('2026-12-28', 6)).toBe('2027-06-28');
    expect(addMonths('2026-08-31', 1)).toBe('2026-09-30');
    expect(addMonths('2026-10-31', 4)).toBe('2027-02-28');
    expect(addMonths('2027-10-31', 4)).toBe('2028-02-29');
    expect(addMonths('2028-02-29', 1)).toBe('2028-03-29');
    expect(addMonths('2028-02-29', 12)).toBe('2029-02-28');
    expect(addMonths('2028-02-29', 48)).toBe('2032-02-29');
    expect(addMonths('2026-01-31', 0)).toBe('2026-01-31');
  });

  test('26d、6m、1y 从某一天往后数', () => {
    expect(['0d', '26d', '6m', '1y', '1825d'].map((span) => addSpan('2026-12-28', span))).toEqual(['2026-12-28', '2027-01-23', '2027-06-28', '2027-12-28', '2031-12-27']);
    expect(addSpan('2028-02-29', '1y')).toBe('2029-02-28');
    expect(['26d', '0d', '12m', '99y'].every((span) => SPAN.test(span))).toBe(true);
    expect(['', 'd', '6', '-6m', '6M', '6 m', '半年', '1.5y', '10000d', '100y', '6m1d'].some((span) => SPAN.test(span))).toBe(false);
    expect(() => addSpan('2026-12-28', '半年')).toThrow();
  });

  test.each(['2026-2-28', '2026-02-29', '2026-13-01', '20261228', ''])('不合法的日期报错：%j', (date) => {
    expect(() => assertDate(date)).toThrow();
  });
});
