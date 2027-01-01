// 客户来问的三样需要：填的怎么读，读出来怎么写，钱是哪一笔来的。
import { expect, test } from 'vitest';
import type { Customer, Needs } from '../../src/api.ts';
import { amountFrom, amountText, barredBy, demandIn, limitOf, maturingIn, productText, sourceOf, spanOf, spanText, spanUntil } from '../../web/src/needs.ts';

test('金额：说几万、写数字都认，认不出来的不猜', () => {
  expect(['13 万', '13万元', '130000', '130,000', '１３万'.normalize('NFKC'), '5.23w', '1.2 亿', '0.5', ' 200 元 '].map(amountFrom)).toEqual([130_000, 130_000, 130_000, 130_000, 130_000, 52_300, 120_000_000, 0.5, 200]);
  for (const text of ['', '万', '十三万', '13 万左右', '-5', '0', '1.2.3', '13 块 5', '10000 亿']) expect(amountFrom(text), text).toBeNull();
});
test('金额写成说得出口的样子，再读回来还是同一个数', () => {
  expect([130_000, 52_300, 52_300.5, 9_999, 1_234_567].map(amountText)).toEqual(['13 万', '5.23 万', '52,300.5', '9,999', '1,234,567']);
  for (const amount of [130_000, 52_300, 52_300.5, 9_999, 1_234_567, 10_000, 120_000_000]) expect(amountFrom(amountText(amount))).toBe(amount);
});
test('多久：常说的几种有名字，十二个月就是一年', () => {
  expect(['1m', '6m', '12m', '1y', '24m', '8m', '45d', '3y'].map(spanText)).toEqual(['一个月', '半年', '一年', '一年', '两年', '8 个月', '45 天', '3 年']);
});
test('说的是哪天，换成往后几天；今天和以前的不算', () => {
  expect(spanUntil('2026-12-28', '2027-02-11')).toBe('45d');
  expect(['2026-12-28', '2026-12-01', '0002-03-04', '', '2099-01-01'].map((date) => spanUntil('2026-12-28', date))).toEqual([null, null, null, null, null]);
});

test('多久写得下几位数，和服务认的一样', () => {
  expect([spanOf(8, 'm'), spanOf(9999, 'd'), spanOf(99, 'y')]).toEqual(['8m', '9999d', '99y']);
  expect([spanOf(0, 'd'), spanOf(10_000, 'd'), spanOf(1000, 'm'), spanOf(100, 'y'), spanOf(NaN, 'd')]).toEqual([null, null, null, null, null]);
});
test('一款产品念成一句：不能卖的只有原因，只是不合需要的内容和原因都有', () => {
  const product = { name: '稳健理财 90 天', class: '理财产品', risk_level: 2, term_days: 90, min_amount: 10_000, ends_on: '2027-03-28', disclosure: null, campaigns: [] };
  const content = '90 天，2027 年 3 月 28 日到期，10,000 元起购，2 级';
  const reasons = [{ bar: 'fluctuation' as const, text: '2 级，客户说不能亏' }, { bar: 'term' as const, text: '赶不上用钱' }];
  expect(productText(product)).toBe(content);
  expect(productText({ ...product, reasons })).toBe(`${content}；2 级，客户说不能亏；赶不上用钱`);
  expect(productText({ name: '股票基金丁', class: '基金', reasons })).toBe('2 级，客户说不能亏；赶不上用钱');
  expect(productText({ ...product, term_days: null, ends_on: null, min_amount: null, risk_level: null })).toBe('期限不固定，起购不限，不分级');
});

test('理财和基金都不列的，说得清为什么', () => {
  const customer: Customer = { age: 46, open_years: 9, open_days: 3285, risk_level: 3, assessed_days_ago: 120, assessment_expired: false, opted_out: false, holdings: [], assets: [], contacts: [], appointment: null };
  expect(barredBy(customer)).toBeNull();
  expect(barredBy({ ...customer, assessed_days_ago: 412, assessment_expired: true })).toBe('风险测评是 412 天前做的，过期了，理财和基金都不列，要先重做测评');
  expect(barredBy({ ...customer, assessed_days_ago: null })).toBe('查不到风险测评的日期，理财和基金都不列，要先重做测评');
  expect(barredBy({ ...customer, risk_level: null, assessed_days_ago: null })).toBe('没有风险等级，理财和基金都不列，要先做风险测评');
  expect(barredBy({ ...customer, age: 16 })).toBe('未满 18 周岁，只列存款');
  // 等级够得着 4 级的长辈才用得上专门流程，别的限制先说
  expect([[65, 4], [64, 4], [65, 3]].map(([age, risk_level]) => limitOf({ ...customer, age: age!, risk_level: risk_level! }))).toEqual(['满 65 周岁，4 级以上的走专门流程', null, null]);
  expect(limitOf({ ...customer, age: 70, risk_level: null })).toBe('没有风险等级，理财和基金都不列，要先做风险测评');
});

const HOLDINGS = [
  { name: '已经到期的', amount: 1, due_in: -2 }, { name: '整存整取三年', amount: 80_000, due_in: 26 }, { name: '稳健理财 90 天', amount: 130_000, due_in: 26 }, { name: '整存整取一年', amount: 50_000, due_in: 8 },
  { name: '大额存单一年', amount: 300_000, due_in: 74 }, { name: '活期储蓄存款', amount: 9_000, due_in: null }, { name: '信用卡金卡', amount: null, due_in: null },
];
test('活期合计只算活期', () => {
  expect(demandIn(HOLDINGS)).toBe(9_000);
  expect(demandIn([...HOLDINGS, { name: '工资卡活期', amount: 1_000, due_in: null }])).toBe(10_000);
  expect(demandIn([])).toBe(0);
});
test('钱是哪一笔来的', () => {
  const maturing = maturingIn(HOLDINGS);
  expect(maturing.map((m) => m.name)).toEqual(['整存整取三年', '稳健理财 90 天', '整存整取一年']);
  const from = (needs: Partial<Needs>, picked: number | null = null) => sourceOf(maturing, { amount: null, available_in: null, needed_in: null, fluctuation: null, ...needs }, picked)?.name ?? null;
  expect(from({})).toBeNull();
  expect(from({ amount: 100_000, available_in: '26d' }, 2)).toBe('稳健理财 90 天'); // 点了以后改过金额，还是那一笔
  expect(from({ amount: 100_000 }, 2)).toBeNull(); // 到手的日子去掉了
  expect(from({ amount: 80_000, available_in: '26d' })).toBe('整存整取三年'); // 助手填的，按金额认
  expect(from({ amount: 100_000, available_in: '26d' })).toBeNull(); // 同一天有两笔，不猜
  expect(from({ amount: 10_000, available_in: '8d' })).toBe('整存整取一年');
  expect(from({ amount: 10_000, available_in: '3d' })).toBeNull();
});
