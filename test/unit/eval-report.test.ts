// 三套回归共用的合计，规则回归的报告，两次结果的对比。
import { describe, expect, test } from 'vitest';
import { compare, comparisonReport } from '../../evals/comparison.ts';
import { allPassed, digest, mergeRuns, percent, spread, summarize, type Case, type Result } from '../../evals/result.ts';
import { casesOf, rulesReport, type RuleTest } from '../../evals/rules-report.ts';

const result = (cases: Case[], more: Partial<Result> = {}): Result =>
  ({ suite: 'chat', at: '2026-12-29T04:00:00.000Z', model: 'deepseek-flash', fingerprints: ['fp_1'], releaseId: 1, asOf: '2026-12-28', cases, costs: {}, ...more });

describe('合计', () => {
  const cases: Case[] = [{ name: '甲', checks: { 工具: [1, 1], 要点: [0, 1] } }, { name: '乙', checks: { 工具: [2, 3] } }, { name: '甲', checks: { 要点: [1, 1] } }];

  test('按检查加起来，同名的用例合成一个', () => {
    expect(summarize(cases)).toEqual({ 工具: [3, 4], 要点: [1, 2] });
    expect(mergeRuns(cases)).toEqual([{ name: '甲', checks: { 工具: [1, 1], 要点: [1, 2] } }, { name: '乙', checks: { 工具: [2, 3] } }]);
    expect(cases.map(allPassed)).toEqual([false, false, true]);
    expect([percent([1, 3]), percent([0, 0])]).toEqual(['33%', '']);
  });

  test('中位和 95 分位取排在那个位置的数，不插值', () => {
    expect(spread([30, 10, 20, 40])).toEqual({ count: 4, median: 20, p95: 40, max: 40 });
    expect(spread(Array.from({ length: 100 }, (_, i) => i + 1))).toEqual({ count: 100, median: 50, p95: 95, max: 100 });
    expect(spread([])).toEqual({ count: 0, median: 0, p95: 0, max: 0 });
  });
});

describe('规则回归的报告', () => {
  const ok = (group: string, title: string, customers: number | null = null): RuleTest => ({ file: `${group}.test.ts`, group, title, passed: true, customers, error: null });
  const rules = (tests: RuleTest[]) => rulesReport(tests, result(casesOf(tests), { suite: 'rules', model: null, fingerprints: [] }), 38, [
    { campaign: 'PensionWeek', label: '养老理财体验周' }, { campaign: 'Pension', label: '名字是别的活动的开头' }, { campaign: 'FundTopUp', label: '基金加仓季' },
  ]);
  const passing = [ok('圈客结果', 'PensionWeek 圈出的人相同', 59), ok('黄金客户', 'PensionWeek：适合'), ok('写法对账', 'exists')];

  test('全过：每个活动过没过、圈出多少人，名字只差后半截的不混在一起', () => {
    const report = rules(passing);
    expect(report).toContain('发布 1，基准日 2026-12-28。用了 38 秒。');
    expect(report).toContain('**3 条全部通过。**');
    expect(report).toContain('| 养老理财体验周（PensionWeek） | 59 | 通过 | 通过 |');
    expect(report).toContain('| 名字是别的活动的开头（Pension） |  | 没有测试 | 没有测试 |');
    expect(report).not.toContain('没有通过的');
  });

  test('没过的写明原因，原因相同的只写一遍', () => {
    const broken = Array.from({ length: 7 }, (_, i): RuleTest => ({ ...ok('圈客结果', `FundTopUp ${i}`), passed: false, error: '端口被占' }));
    const report = rules([...passing, ...broken]);
    expect(report).toContain('**10 条里有 7 条没有通过**');
    expect(report).toContain('| 基金加仓季（FundTopUp） |  | **没有通过** | 没有测试 |');
    expect(report.match(/端口被占/g)).toHaveLength(1);
    expect(report).toContain('- 还有 2 条');
  });
});

describe('两次对比', () => {
  const before = result([
    { name: '甲', checks: { 工具: [3, 3], 要点: [1, 3] } }, { name: '乙', checks: { 工具: [3, 3], 引文: [5, 5] } }, { name: '丙', checks: { 工具: [0, 3] } },
  ], { costs: { '中位（毫秒）': 700, 费用: null } });
  const after = result([
    { name: '甲', checks: { 工具: [2, 3], 要点: [6, 6] } }, { name: '乙', checks: { 工具: [0, 3], 引文: [0, 0] } }, { name: '丁', checks: { 工具: [0, 3] } },
  ], { model: 'deepseek-v4-pro', costs: { '中位（毫秒）': 2100.456, 费用: 0.01 } });

  test('只比两边都有的，差得多的在前。跑的遍数不同也能比，没有东西可判的不比', () => {
    const c = compare(before, after);
    expect(c.checks).toEqual([{ check: '工具', before: [6, 6], after: [2, 6] }, { check: '要点', before: [1, 3], after: [6, 6] }]);
    expect(c.worse.map((w) => [w.name, w.check])).toEqual([['乙', '工具'], ['甲', '工具']]);
    expect(c.better.map((w) => [w.name, w.check])).toEqual([['甲', '要点']]);
    expect([c.common, c.altered, c.onlyBefore, c.onlyAfter]).toEqual([2, [], ['丙'], ['丁']]);
  });

  test('两次之间题目改过的不比，报告里列出来', () => {
    const [was, is] = ['旧', '新'].map((text) => result([{ name: '甲', input: digest(text), checks: { 要点: [Number(text === '新'), 1] } }, { name: '乙', input: digest('没改'), checks: { 要点: [1, 1] } }])) as [Result, Result];
    expect(compare(was, is)).toMatchObject({ common: 1, altered: ['甲'], better: [], checks: [{ check: '要点', before: [1, 1], after: [1, 1] }] });
    expect(comparisonReport([was, '前'], [is, '后'])).toContain('- 改过：甲');
  });

  test('报告写明哪里变差；发布不同时提醒', () => {
    const report = comparisonReport([before, '前'], [{ ...after, releaseId: 2 }, '后']);
    expect(report).toContain('| 模型 | deepseek-flash | deepseek-v4-pro |');
    expect(report).toContain('| 工具 | 6/6（100%） | 2/6（33%） | **变差 67 个百分点** |');
    expect(report).toContain('| 乙 | 工具 | 3/3 | 0/3 |');
    expect(report).toContain('| 中位（毫秒） | 700 | 2100 |');
    expect(report).toContain('| 费用 | 不知道 | 0.01 |');
    expect(report).toContain('两次用的发布或基准日不同');
    expect(comparisonReport([before, '前'], [before, '后'])).not.toMatch(/变差 \d|发布或基准日不同|没有比的用例/);
  });
});
