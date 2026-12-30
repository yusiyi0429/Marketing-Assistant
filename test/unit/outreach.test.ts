// 名单怎么排、为什么排在这里、程序核对的几样。查库的部分见 test/integration/outreach.test.ts。
import { describe, expect, test } from 'vitest';
import type { Candidate } from '../../src/api.ts';
import { arrange, placeReason } from '../../src/outreach/lists.ts';
import { checksOf, type Appointment } from '../../src/outreach/standing.ts';

const candidate = (id: number, about: Partial<Candidate> = {}): Candidate =>
  ({ customer_id: String(id), measure: null, maturing: null, connected_calls: 0, missed_today: 0, other_campaigns: 0, ...about });
const due = (days: number) => ({ maturing: { name: '整存整取一年', amount: 10_000, due_in: days } });

describe('名单的先后', () => {
  const sorted = (...all: Candidate[]) => arrange(all).map((c) => Number(c.customer_id));
  test('有到期的在前，日子近的更前；再照排法从大到小；再按客户号', () => {
    expect(sorted(candidate(1, { measure: 500 }), candidate(2, { measure: 900 }), candidate(3, due(30)), candidate(4, due(0)))).toEqual([4, 3, 2, 1]);
    expect(sorted(candidate(5, { ...due(3), measure: 1 }), candidate(6, { ...due(3), measure: 2 }))).toEqual([6, 5]);
    expect(sorted(candidate(8), candidate(10), candidate(9))).toEqual([8, 9, 10]);
    // 算不出数的在有数的后面，客户号按数比，不按文字
    expect(sorted(candidate(100), candidate(99), candidate(101, { measure: 0 }))).toEqual([101, 99, 100]);
  });
  test('今天没接通过的放最后，里面照样排', () => {
    expect(sorted(candidate(1, { ...due(1), missed_today: 1 }), candidate(2, { missed_today: 1 }), candidate(3))).toEqual([3, 1, 2]);
  });
});

test('为什么排在这里', () => {
  const order = { label: '活期存款合计', unit: '元' };
  expect(placeReason(candidate(1, { ...due(10), measure: 5 }), order)).toBe('整存整取一年 10 天后到期，30 天内有到期的排在前面');
  expect(placeReason(candidate(1, due(0)), null)).toBe('整存整取一年今天到期，30 天内有到期的排在前面');
  expect(placeReason(candidate(1, { measure: 1_234_567 }), order)).toBe('活期存款合计 1,234,567 元，从大到小排');
  expect(placeReason(candidate(1), null)).toBe('30 天内没有到期的，按客户号排');
  expect(placeReason(candidate(1, { missed_today: 1 }), null)).toBe('今天没接通过 1 次，排在最后几位；30 天内没有到期的，按客户号排');
});

test('程序核对的几样：约好的日子、今天没接通几次、名额', () => {
  const booked = (date: string): Appointment => ({ customer: '1', date, time: null, campaign: null, reason: '看说明书', kind: 'outreach' });
  const failed = (about: Parameters<typeof checksOf>[1]) => checksOf('2026-12-28', about).filter((c) => c.status !== 'met').map((c) => c.shown);
  expect(failed({ appointment: undefined, missed: 0 })).toEqual([]);
  expect(failed({ appointment: booked('2026-12-28'), missed: 1, left: 1 })).toEqual([]);
  expect(failed({ appointment: booked('2026-12-29'), missed: 2, left: 0 })).toEqual(['约好 2026-12-29 联系', '没接通 2 次', '还剩 0 个']);
});
