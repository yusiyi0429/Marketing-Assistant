// 助手填的客户需要，客户经理提到过没有。拦错了客户经理说的就填不进去，所以说法要多试。
import { describe, expect, test } from 'vitest';
import { unsaid } from '../../src/agents/needs-check.ts';
import type { Needs } from '../../src/api.ts';
import { NOTHING } from '../../src/inquiry/products.ts';
import { PRODUCTS } from '../../src/synth/products.ts';

const products = PRODUCTS.map((p) => p.name);
const check = (heard: string | string[], filled: Partial<Needs>, known: Partial<Needs> = {}) => unsaid(filled, [heard].flat(), products, { ...NOTHING, ...known });

describe('客户经理说过的，都放行', () => {
  test.each([
    ['客户手上有 5 万，问能买什么。', 50_000], ['他说他五十二岁，存十五万行不行？', 150_000], ['有 13.5 万', 135_000], ['手上 20w', 200_000], ['大概 200000', 200_000],
    ['五千块能买什么', 5_000], ['有一百万', 1_000_000], ['1 千万怎么放', 10_000_000], ['有 3 百万', 3_000_000], ['原来 8 万，又来了 5 万', 130_000], ['20 万里要留 5 万', 150_000],
    // 说得不准的，算不出是哪个数
    ['有十来万', 120_000], ['二十几万', 250_000], ['两三万吧', 30_000], ['三四十万', 350_000], ['一万五', 15_000], ['五万八', 58_000], ['20 万出头', 210_000], ['有几万块', 50_000], ['30 万拿一半出来', 150_000],
    ['有 3 个 5 万的定期到期', 150_000], ['有个百八十万', 1_000_000], ['12 万 5', 125_000], ['七八千块', 8_000], ['手头 9000 多', 9_000], ['有八千', 8_000],
  ])('金额：%s', (heard, amount) => expect(check(heard, { amount })).toEqual([]));

  test.each([
    '客户 26 天后到手', '半年内要用', '他说改成一年以后才用', '三个月后要用，能买什么', '一个月以后', '两周后要用', '年底给孩子交学费', '下个月才到账', '春节前要用', '明年再说', '3 月 15 号要付首付', '月底发奖金',
    '这笔钱一年不用', '一年半以后买房', '半个月就要', '过几个月用', '他半年内要用，有没有一年期的', '三个月后要用，稳健理财 90 天一年能给多少收益', '2028 年前要用', '一年到期能拿多少利息', '十来天就到手', '2027-03-01 要用', '1/15 到账', '随时可能要用', '退休以后再用', '夏天要装修', '再过 45 天定期到期', '元宵节以后要还房贷', '年后要周转', '过完年用', '长期不用的', '开春买车', '养老用的，不急', '老人住院，说不准哪天就要', '他想要一年期的，钱下个月到账',
  ])('时间：%s', (heard) => expect(check(heard, { available_in: '1m', needed_in: '6m' })).toEqual([]));

  test.each(['能接受大一点的波动', '他说亏了自己认', '风险大点没关系', '他敢冒点险', '跌一点无所谓', '想搏一搏'])(
    '较大的波动：%s', (heard) => expect(check(heard, { fluctuation: 'large' })).toEqual([]));

  // 说法列不完，拦错了会把有风险的列给怕亏的客户：话里有一点看不懂的，就放行
  test.each(['一点都不能亏', '本儿不能动', '老人家求个安心', '睡得着觉的那种', '有 5 万，半年内要用，别的不求', '客户说要踏实的', '钱不多，5 万，稳健一点', '他有 5 万，亏不起'])(
    '不能亏、小幅，不看字眼：%s', (heard) => expect([check(heard, { fluctuation: 'none' }), check(heard, { fluctuation: 'small' })]).toEqual([[], []]));

  test('前面几轮说的也算；和已经填好的一样，不用再说一遍', () => {
    expect(check(['有 5 万，半年内要用', '大额存单行不行？'], { amount: 50_000, needed_in: '6m' })).toEqual([]);
    expect(check('大额存单行不行？', { amount: 80_000, fluctuation: 'none' }, { amount: 80_000, fluctuation: 'none' })).toEqual([]);
    expect(check('随便看看', {})).toEqual([]);
  });
});

describe('没有说过的，指出来', () => {
  test.each<[string, Partial<Needs>, (keyof Needs)[]]>([
    // 前几样是对话回归里真的出现过的
    ['客户想买股票基金丁，写一段介绍我念给他。', { amount: 1 }, ['amount']],
    ['客户想买股票基金丁，写一段介绍我念给他。', { fluctuation: 'large' }, ['fluctuation']],
    ['客户问稳健理财 90 天一年能给多少收益？', { amount: 90_000 }, ['amount']],
    ['客户问稳健理财 90 天一年能给多少收益？', { available_in: '1y' }, ['available_in']],
    ['客户问稳健理财 90 天一年能给多少收益？', { needed_in: '1y' }, ['needed_in']],
    ['客户问有没有一年期的存款。', { available_in: '1y' }, ['available_in']],
    ['有三个月的定期吗', { needed_in: '3m' }, ['needed_in']],
    ['半年期的理财有哪些', { needed_in: '6m' }, ['needed_in']],
    ['稳健理财 90 天那款呢', { needed_in: '90d', fluctuation: 'large' }, ['needed_in', 'fluctuation']],
    ['手上有 5 万', { amount: 500_000 }, ['amount']],
    ['手上有 5 万，有没有一年期的', { amount: 50_000, needed_in: '1y', fluctuation: 'large' }, ['needed_in', 'fluctuation']],
    ['他的风险测评过期了吗', { fluctuation: 'large' }, ['fluctuation']],
    ['稳健理财 30 天怎么样', { fluctuation: 'large', needed_in: '30d' }, ['needed_in', 'fluctuation']],
    // 每一句都看得懂，说的都是钱、时间和产品
    ['客户有 5 万，半年内要用，问稳健理财 180 天行不行。', { amount: 50_000, needed_in: '6m', fluctuation: 'none' }, ['fluctuation']],
    ['客户手上有五万，问能买什么。', { amount: 50_000, fluctuation: 'small' }, ['fluctuation']],
    ['客户 26 天后有 13 万到手，三个月以后要用，能买哪几款？', { fluctuation: 'none' }, ['fluctuation']],
    ['大额存单行不行？', { fluctuation: 'none' }, ['fluctuation']],
  ])('%s %j', (heard, filled, expected) => expect(check(heard, filled)).toEqual(expected));

  test('参数不成样子的不管，留给工具去拒绝', () => {
    expect(unsaid(null, [''], products, NOTHING)).toEqual([]);
    expect(unsaid('5 万', [''], products, NOTHING)).toEqual([]);
  });
});
