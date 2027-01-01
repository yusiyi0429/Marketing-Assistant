// 首页、名单、签入用到的几个小函数。
import { expect, test } from 'vitest';
import { dayOf, nearDayOf, wan, weekdayOf, whenOf, withWeekday } from '../../web/src/format.ts';
import { heldBy, verdictOf } from '../../web/src/held.ts';
import { matching } from '../../web/src/operators.ts';
import { campaignAt, following, HOME, listAt } from '../../web/src/places.ts';

test('地址里只有活动，别的都是首页', () => {
  expect(campaignAt(listAt('LargeCertificate'))).toBe('LargeCertificate');
  for (const hash of [HOME, '', '#', '#/a/b', '#/23750 ']) expect(campaignAt(hash), hash).toBeNull();
});

test('下一位：接着往下，到底了从头接上。这一位已经不在名单里的，从第一位起', () => {
  const next = (now: string[], id: string) => following(['1', '2', '3', '4'], id).find((x) => now.includes(x));
  expect(next(['2', '3', '4'], '1')).toBe('2'); // 谈完离开了名单
  expect(next(['1', '2', '4', '3'], '3')).toBe('4'); // 没接通排到了最后
  expect(next(['1', '2'], '2')).toBe('1');
  expect(next(['1', '2', '3'], '4')).toBe('1');
  expect(following(['1', '2'], '9')).toEqual(['1', '2']);
});

test('签入：工号、姓名都搜得到，开头对上的在前', () => {
  const operators = [['1001', '林晓'], ['1010', '晓林'], ['1100', '陈默'], ['1200', '林一']].map(([id, name]) => ({ id: id!, name: name! }));
  const found = (query: string) => matching(operators, query).map((o) => o.id);
  expect(found('林')).toEqual(['1001', '1200', '1010']);
  expect(found(' 100')).toEqual(['1001', '1100']);
  expect(found('10')).toEqual(['1001', '1010', '1100']);
  expect(found('')).toHaveLength(4);
  expect(found('王')).toEqual([]);
});

test('日期写成月日和周几', () => {
  expect(dayOf('2027-01-05')).toBe('1 月 5 日');
  expect(['2026-12-28', '2026-12-31', '2027-01-03', '2028-02-29'].map(weekdayOf)).toEqual(['周一', '周四', '周日', '周二']);
  expect(whenOf({ date: '2026-12-31', time: '15:00' })).toBe('12 月 31 日 周四 15:00');
  expect([null, '', undefined].map((time) => whenOf({ date: '2027-01-05', time }))).toEqual(Array(3).fill('1 月 5 日 周二'));
  expect(['2027-01-05', '15:00', '2027-01-05 到期再谈'].map(withWeekday)).toEqual(['2027-01-05 周二', '15:00', '2027-01-05 到期再谈']);
});

test('金额写成几万，不到一万的写元', () => {
  expect([486_000, 200_000, 75_879, 10_000, 9_999, 50].map(wan)).toEqual(['48.6 万', '20 万', '7.6 万', '1 万', '9,999 元', '50 元']);
});

test('一年以内的日子不写年份', () => {
  expect(['2027-06-28', '2027-12-28', '2028-01-18'].map((date) => nearDayOf('2026-12-28', date))).toEqual(['6 月 28 日', '12 月 28 日', '2028 年 1 月 18 日']);
});

test('没有推的五种原因各有各的说法', () => {
  expect(heldBy({ reason: 'quota', by: null })).toBe('名额已经用完了');
  expect(heldBy({ reason: 'appointment_only', by: '大额存单专享' })).toBe('这次只谈客户约好的大额存单专享');
  expect(heldBy({ reason: 'appointment_only', by: null })).toBe('这次只谈客户约好的事');
  expect(heldBy({ reason: 'exclusive_group', by: '养老理财体验周' })).toBe('和养老理财体验周一次只推一个');
  expect(heldBy({ reason: 'not_alongside', by: '长辈存款关怀' })).toBe('不能和长辈存款关怀在同一通里讲');
  expect(heldBy({ reason: 'top_n', by: null })).toBe('这次推荐的个数满了');
});

test('适合和能联系分开说', () => {
  expect([[true, true], [true, false], [false, false]].map(([suitable, contactable]) => verdictOf({ suitable: suitable!, contactable: contactable! }))).toEqual(['适合，能联系', '适合，现在不能联系', '不适合']);
});
