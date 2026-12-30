import { describe, expect, test } from 'vitest';
import { judge, show } from '../../src/engine/evidence.ts';
import type { Judgement, Leaf } from '../../src/rules/generate.ts';

const AS_OF = '2026-12-28';
const base = { missing: 'fail', unit: null, by: null } as const;
const age: Leaf = { ...base, column: 'birthDate', test: { op: '<=', value: '1966-12-28' }, label: '年龄', unit: '周岁', by: 'yearsSince' };
const risk: Leaf = { ...base, column: 'riskLevel', test: { op: '=', value: 1 }, label: '风险等级', unit: '级' };
const optOut: Leaf = { ...base, column: 'optOut', test: { op: '=', value: false }, label: '谢绝营销' };
const average: Leaf = { ...base, column: 'value1', countColumn: 'count1', test: { op: '>=', value: 500_000 }, label: '月日均资产', unit: '元' };
const maturing: Leaf = {
  ...base, column: 'count2', test: { op: '>=', value: 1 }, label: '持有记录', unit: '笔', nearest: { column: 'value2', by: 'daysUntil', event: '到期' },
};
const recent: Leaf = { ...maturing, test: { op: '=', value: 0 }, nearest: { column: 'value2', by: 'daysSince', event: '交易' } };

describe('判定', () => {
  test('取回的字符串按门槛的类型比', () => {
    expect(judge(age, { birthDate: '1966-12-28' })).toBe('met');
    expect(judge(age, { birthDate: '1966-12-29' })).toBe('not_met');
    expect(judge(average, { value1: '500000.00', count1: '3' })).toBe('met');
    expect(judge(average, { value1: '99999.99', count1: '3' })).toBe('not_met'); // 按字符串比会判反
    expect(judge(optOut, { optOut: 'false' })).toBe('met');
    expect(judge(optOut, { optOut: 'true' })).toBe('not_met');
  });

  test('缺数据：属性没有值，或者求平均时一条记录都没有', () => {
    expect(judge(risk, {})).toBe('no_data');
    expect(judge(average, { value1: '0', count1: '0' })).toBe('no_data');
    // “不属于某客群”内联之后，缺数据算满足
    expect(judge({ ...risk, missing: 'pass' }, {})).toBe('met');
    expect(judge({ ...average, missing: 'pass' }, { value1: '0', count1: '0' })).toBe('met');
  });

  test('“或”有一支满足就满足，“且”有一支不满足就不满足，缺数据只在说不准时才算缺', () => {
    const old = { birthDate: '1950-01-01' };
    const young = { birthDate: '1990-01-01' };
    const cases: [Judgement, Record<string, string>, string][] = [
      [{ any: [age, risk] }, old, 'met'], [{ any: [age, risk] }, young, 'no_data'], [{ any: [age, risk] }, { ...young, riskLevel: '2' }, 'not_met'],
      [{ all: [age, risk] }, old, 'no_data'], [{ all: [age, risk] }, young, 'not_met'], [{ all: [age, risk] }, { ...old, riskLevel: '1' }, 'met'],
    ];
    for (const [judgement, row, expected] of cases) expect(judge(judgement, row), JSON.stringify([judgement, row])).toBe(expected);
  });
});

test('展示值只有折算后的数，不带原始日期', () => {
  const cases: [Judgement, Record<string, string>, string | null][] = [
    [age, { birthDate: '1969-12-28' }, '57 周岁'],
    [risk, { riskLevel: '3' }, '3 级'],
    [risk, {}, null],
    [optOut, { optOut: 'false' }, '未谢绝营销'],
    [optOut, { optOut: 'true' }, '谢绝营销'],
    [average, { value1: '490000.0000', count1: '3' }, '490,000 元'],
    [average, { value1: '0', count1: '0' }, null],
    [maturing, { count2: '0' }, '0 笔'],
    [maturing, { count2: '1', value2: '2027-01-07' }, '1 笔，最近一笔 10 天后到期'],
    [maturing, { count2: '2', value2: AS_OF }, '2 笔，最近一笔今天到期'],
    [recent, { count2: '1', value2: '2026-09-30' }, '1 笔，最近一笔 89 天前交易'],
    // 条件直接拿日期比的，也只说离基准日多远
    [{ column: 'latest', label: '到期日', unit: null, by: null, test: { op: '>=', value: '2027-01-01' }, missing: 'fail' }, { latest: '2027-01-07' }, '10 天后'],
    [{ all: [maturing] }, { count2: '0' }, '0 笔'],
    [{ any: [age, risk] }, { birthDate: '1961-12-20' }, '年龄 65 周岁；风险等级 缺数据'],
  ];
  for (const [judgement, row, expected] of cases) expect(show(judgement, row, AS_OF), JSON.stringify(row)).toBe(expected);
});
