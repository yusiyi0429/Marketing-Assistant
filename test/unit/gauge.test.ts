// 从条件的文字里读门槛。文字和实际值照服务给的原样，写法见 src/rules/readback.ts 和 src/engine/evidence.ts。
import { describe, expect, test } from 'vitest';
import { gaugeOf, labelsOf } from '../../web/src/gauge.ts';

const read = (text: string, shown: string | null, status: 'met' | 'not_met' | 'no_data' = 'met') => gaugeOf({ text, shown, status });

describe('读得出门槛的', () => {
  test.each([
    ['活期存款的持有金额合计不低于 200,000 元', '486,135.01 元', { gates: [200_000], gate: '门槛 20 万', value: 486_135.01, shown: '活期存款 48.6 万' }],
    ['近 30 天内信用卡消费的交易金额合计不低于 5,000 元', '7,509.05 元', { gates: [5_000], gate: '门槛 5,000 元', value: 7_509.05, shown: '信用卡消费 7,509 元' }],
    ['属于财富客户（近 3 个整月的月日均资产平均不低于 500,000 元）', '1,386,894.23 元', { gates: [500_000], gate: '门槛 50 万', value: 1_386_894.23, shown: '月日均资产 138.7 万' }],
    ['年龄不低于 55 周岁', '57 周岁', { gates: [55], gate: '满 55 周岁', value: 57, shown: '57 周岁' }],
    ['年龄在 30 至 59 周岁之间', '36 周岁', { gates: [30, 59], gate: '30 至 59 周岁', value: 36, shown: '36 周岁' }],
    ['开户天数不低于 365 天', '1,384 天', { gates: [365], gate: '满 365 天', value: 1_384, shown: '开户 1,384 天' }],
    ['开户天数低于 90 天', '34 天', { gates: [90], gate: '不到 90 天', value: 34, shown: '开户 34 天' }],
    ['近 30 天内信用卡消费不少于 5 笔', '7 笔', { gates: [5], gate: '门槛 5 笔', value: 7, shown: '信用卡消费 7 笔' }],
    ['属于临期定存客户（持有 0 至 30 天内到期的定期存款）', '2 笔，最近一笔 5 天后到期', { gates: [30], gate: '30 天内到期', value: 5, shown: '还有 5 天' }],
    ['持有 0 至 15 天内到期的理财产品', '1 笔，最近一笔今天到期', { gates: [15], gate: '15 天内到期', value: 0, shown: '今天到期' }],
    ['属于代发工资客户（近 60 天内有代发工资入账）', '2 笔，最近一笔 26 天前交易', { gates: [60], gate: '近 60 天内', value: 26, shown: '最近一笔 26 天前' }],
  ])('%s', (text, shown, expected) => {
    expect(read(text, shown)).toMatchObject(expected);
  });
  test('“或”着的，画满足的那一支', () => {
    const either = '年龄不低于 60 周岁，或风险等级为 1 级';
    expect(read(either, '年龄 72 周岁；风险等级 2 级')).toMatchObject({ gates: [60], value: 72, shown: '72 周岁' });
    expect(read(either, '年龄 57 周岁；风险等级 1 级')).toBeNull();
  });
});

test.each([
  ['持有信用卡', '1 笔'], ['未持有理财产品', '0 笔'], ['近 90 天内信用卡消费为 0 笔', '0 笔'], ['近 180 天内没有交易流水', '0 笔'],
  ['上月的月日均资产不低于 200,000 元', '1 个月'], // 实际值说的是几个月，不是多少钱
  ['年龄不低于 55 周岁', null],
])('读不出来的只写文字：%s', (text, shown) => {
  expect(read(text, shown)).toBeNull();
});
test('没有满足的不画', () => {
  expect(read('年龄不低于 55 周岁', '50 周岁', 'not_met')).toBeNull();
});

test('门槛和实际值都在尺子里，两个名字不叠在一起', () => {
  const cases = [read('活期存款的持有金额合计不低于 200,000 元', '200,000 元'), read('活期存款的持有金额合计不低于 200,000 元', '486,135.01 元'), read('活期存款的持有金额合计不低于 200,000 元', '99,000,000 元'),
    read('年龄不低于 60 周岁，或风险等级为 1 级', '年龄 101 周岁；风险等级 2 级'), read('年龄不低于 60 周岁', '61 周岁'), read('年龄不低于 60 周岁', '85 周岁'), read('活期存款的持有金额合计不低于 200,000 元', '400,000 元'), read('开户天数低于 90 天', '5 天'), read('近 30 天内信用卡消费的交易金额合计不低于 5,000 元', '9,800 元'), read('年龄在 30 至 59 周岁之间', '30 周岁'), read('持有 0 至 30 天内到期的定期存款', '1 笔，最近一笔今天到期'), read('持有 0 至 30 天内到期的定期存款', '1 笔，最近一笔 30 天后到期')];
  // 448px 是画得出两个名字并排的最窄的尺子，汉字宽 13px
  const spanOf = ({ at, side }: { at: number; side: 'left' | 'right' }, text: string): [number, number] => {
    const width = ([...text].reduce((sum, c) => sum + (/\p{Script=Han}/u.test(c) ? 13 : 7.3), 0) / 448) * 100;
    return side === 'left' ? [at, at + width] : [at - width, at];
  };
  for (const gauge of cases) {
    const { ticks, fill, gate, value } = labelsOf(gauge!);
    for (const at of [...ticks, fill]) { expect(at).toBeGreaterThanOrEqual(0); expect(at).toBeLessThanOrEqual(100); }
    const [a, b] = [spanOf(gate, gauge!.gate), spanOf(value, gauge!.shown)].sort((x, y) => x[0] - y[0]) as [[number, number], [number, number]];
    expect(a[1], JSON.stringify(gauge)).toBeLessThanOrEqual(b[0]);
    expect(a[0], JSON.stringify(gauge)).toBeGreaterThanOrEqual(0);
    expect(b[1], JSON.stringify(gauge)).toBeLessThanOrEqual(100.5);
  }
});
