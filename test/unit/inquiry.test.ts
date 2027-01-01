// 客户来问：哪几款能卖，没有列进来的为什么。只算数，不查库。
import { describe, expect, test } from 'vitest';
import type { Needs, UnfitProduct } from '../../src/api.ts';
import { compare, find, type Buyer, type Product } from '../../src/inquiry/fit.ts';
import { PRODUCTS } from '../../src/synth/products.ts';
import { readSemantics } from '../fixtures.ts';

const AS_OF = '2026-12-28';
const NOTHING: Needs = { amount: null, available_in: null, needed_in: null, fluctuation: null };
const buyer = (more: Partial<Buyer> = {}): Buyer => ({ level: 3, assessed: '2026-06-01', born: '1980-05-05', ...more });
const product = (name: string, more: Partial<Product> = {}): Product => ({
  id: 0, name, class: '整存整取', risk_level: null, term_days: null, min_amount: null, disclosure: null, on_sale: true, not_alongside: null, campaigns: [], ...more,
});
const wealth = (name: string, level: number | null, more: Partial<Product> = {}) => product(name, { class: '理财产品', risk_level: level, min_amount: 10_000, disclosure: '理财非存款，产品有风险，投资须谨慎。', ...more });
const barsOf = (unfit: UnfitProduct[]) => Object.fromEntries(unfit.map((p) => [p.name, p.reasons.map((r) => r.bar)]));
const textOf = (p: Product, who: Buyer, needs: Partial<Needs> = {}) => find([p], who, { ...NOTHING, ...needs }, AS_OF).unfit[0]?.reasons.map((r) => r.text);

test('没有填的不拦；期限短的在前，没有期限的最前；等级正好相等的能卖', () => {
  const shelf = [product('一年', { term_days: 365 }), wealth('理财 90 天', 3, { term_days: 90 }), wealth('基金', 2, { class: '基金' }), wealth('四级', 4), product('停售的', { on_sale: false })];
  const { products, unfit, needs, relax } = find(shelf, buyer(), NOTHING, AS_OF);
  expect(products.map((p) => p.name)).toEqual(['基金', '理财 90 天', '一年']);
  expect(products[1]).toEqual({
    name: '理财 90 天', class: '理财产品', risk_level: 3, term_days: 90, min_amount: 10_000, ends_on: '2027-03-28', disclosure: '理财非存款，产品有风险，投资须谨慎。', campaigns: [],
  });
  expect(products[0]!.ends_on).toBeNull();
  expect(unfit).toEqual([
    { name: '四级', class: '理财产品', reasons: [{ bar: 'over_level', text: '4 级，超过客户的 3 级' }] },
    { name: '停售的', class: '整存整取', reasons: [{ bar: 'off_sale', text: '已经停售' }] },
  ]);
  expect(needs).toEqual({ ...NOTHING, available_on: AS_OF, needed_by: null });
  expect(relax).toEqual([]);
});

describe('等级、测评和年龄，都用基准日算', () => {
  const shelf = [product('存款'), wealth('二级', 2), wealth('四级', 4)];
  const bars = (more: Partial<Buyer>) => barsOf(find(shelf, buyer({ level: 5, ...more }), NOTHING, AS_OF).unfit);

  test('没有测评过的，只列存款', () => {
    expect(bars({ level: null, assessed: null })).toEqual({ 二级: ['no_level'], 四级: ['no_level'] });
    expect(textOf(shelf[1]!, buyer({ level: null, assessed: null }))).toEqual(['客户没有风险等级，要先做风险测评']);
  });
  test('测评满一周年的当天就算过期，前一天不算', () => {
    expect(bars({ assessed: '2025-12-29' })).toEqual({});
    expect(bars({ assessed: '2025-12-28' })).toEqual({ 二级: ['expired'], 四级: ['expired'] });
    expect(find(shelf, buyer({ assessed: '2024-02-29' }), NOTHING, '2025-02-28').unfit.map((p) => p.name)).toEqual(['四级']);
    expect(barsOf(find(shelf, buyer({ assessed: '2024-02-29' }), NOTHING, '2025-03-01').unfit)).toMatchObject({ 二级: ['expired'] });
    expect(textOf(shelf[1]!, buyer({ assessed: '2025-12-28' }))).toEqual(['客户的风险测评满 12 个月了，要重做']);
  });
  test('有等级、没有测评日期的，说不清过没过期，也不卖', () => {
    expect(bars({ assessed: null })).toEqual({ 二级: ['expired'], 四级: ['expired'] });
  });
  test('第 18 个生日当天能买，前一天只列存款', () => {
    expect(bars({ born: '2008-12-28' })).toEqual({});
    expect(bars({ born: '2008-12-29' })).toEqual({ 二级: ['minor'], 四级: ['minor'] });
  });
  test('第 65 个生日当天起，4 级以上的要走专门的流程，前一天不用；4 级以下的不受影响', () => {
    expect(bars({ born: '1961-12-29' })).toEqual({});
    expect(bars({ born: '1961-12-28' })).toEqual({ 四级: ['senior'] });
  });
  test('理财和基金没有写等级的，核对不了，不当成存款', () => {
    expect(textOf(wealth('没写等级', null), buyer())).toEqual(['这款产品没有写风险等级，核对不了']);
  });
});

describe('三样需要', () => {
  test('能接受的波动：不能亏只列存款，小幅到 2 级，较大到客户自己的等级', () => {
    const shelf = [product('存款'), wealth('一级', 1), wealth('二级', 2), wealth('三级', 3), wealth('四级', 4)];
    const fits = (fluctuation: Needs['fluctuation'], level = 3) => find(shelf, buyer({ level }), { ...NOTHING, fluctuation }, AS_OF).products.map((p) => p.name);
    expect(fits('none')).toEqual(['存款']);
    expect(fits('small')).toEqual(['存款', '一级', '二级']);
    expect(fits('small', 1)).toEqual(['存款', '一级']); // 哪一档都不超过客户的等级
    expect(fits('large')).toEqual(['存款', '一级', '二级', '三级']);
    expect(textOf(shelf[1]!, buyer(), { fluctuation: 'none' })).toEqual(['1 级，客户说不能亏']);
    expect(textOf(shelf[3]!, buyer(), { fluctuation: 'small' })).toEqual(['3 级，超过客户能接受的小幅波动']);
  });

  test('起购金额正好相等的能买，差一分钱不行；没有起购金额的不看', () => {
    const large = product('大额存单', { min_amount: 200_000 });
    expect(find([large, product('活期')], buyer(), { ...NOTHING, amount: 200_000 }, AS_OF).unfit).toEqual([]);
    expect(textOf(large, buyer(), { amount: 199_999.99 })).toEqual(['20 万元起购，客户有 199,999.99 元']);
    expect(textOf(large, buyer(), { amount: 130_000 })).toEqual(['20 万元起购，客户有 13 万元']);
  });

  test('到期日正好是要用钱的那天，算赶得上，晚一天就赶不上；没有期限的不算赶不上', () => {
    const shelf = [product('活期'), product('182 天', { term_days: 182 }), product('183 天', { term_days: 183 })]; // 6 个月后是 2027-06-28，隔 182 天
    const { products, unfit, needs } = find(shelf, buyer(), { ...NOTHING, needed_in: '6m' }, AS_OF);
    expect(needs).toMatchObject({ available_on: AS_OF, needed_by: '2027-06-28' });
    expect(products.map((p) => [p.name, p.ends_on])).toEqual([['活期', null], ['182 天', '2027-06-28']]);
    expect(unfit).toEqual([{ name: '183 天', class: '整存整取', reasons: [{ bar: 'term', text: '2027-06-29 到期，赶不上 2027-06-28 用钱', ends_on: '2027-06-29' }] }]);
  });

  test('从钱能动用的那天起算，要用钱的日子还是从基准日算', () => {
    const shelf = [wealth('90 天', 2, { term_days: 90 }), wealth('180 天', 2, { term_days: 180 })];
    const found = find(shelf, buyer(), { ...NOTHING, available_in: '26d', needed_in: '6m' }, AS_OF);
    expect(found.needs).toMatchObject({ available_on: '2027-01-23', needed_by: '2027-06-28' });
    expect(found.products.map((p) => [p.name, p.ends_on])).toEqual([['90 天', '2027-04-23']]);
    expect(found.unfit[0]!.reasons).toEqual([{ bar: 'term', text: '2027-07-22 到期，赶不上 2027-06-28 用钱', ends_on: '2027-07-22' }]);
  });
});

test('没过的原因都写上，不只写第一条。因为等级、测评、年龄没过的，不说它的期限和起购金额', () => {
  const four = wealth('四级五年', 4, { on_sale: false, term_days: 1_825, min_amount: 50_000 });
  const needs: Needs = { amount: 10_000, available_in: null, needed_in: '1y', fluctuation: 'small' };
  const { unfit } = find([four], buyer({ level: 3, assessed: '2025-01-01', born: '1950-01-01' }), needs, AS_OF);
  expect(unfit[0]!.reasons.map((r) => r.bar)).toEqual(['off_sale', 'expired', 'over_level', 'senior', 'fluctuation', 'minimum', 'term']);
  expect(unfit[0]!.reasons.slice(-2).map((r) => r.text)).toEqual(['客户的钱不够起购', '赶不上客户用钱']);
  expect(Object.keys(unfit[0]!)).toEqual(['name', 'class', 'reasons']);
  expect(unfit[0]!.reasons.filter((r) => 'ends_on' in r)).toEqual([]);
  expect(JSON.stringify(unfit)).not.toMatch(/1825|1,825|50,?000|5 万|2031/);
});

test('这一通讲的活动写着不讲这类的，不列，写明是哪个活动', () => {
  expect(textOf(wealth('理财', 2, { not_alongside: '长辈存款关怀' }), buyer())).toEqual(['这次在讲长辈存款关怀，不讲这类产品']);
});

describe('放宽哪一样', () => {
  const shelf = [
    product('一年，差起购', { term_days: 90, min_amount: 200_000 }), product('三年，差期限', { term_days: 1_095 }), wealth('三级，差波动', 3, { term_days: 90, min_amount: 1_000 }),
    wealth('两样都差', 3, { term_days: 1_095, min_amount: 1_000 }), wealth('等级不够', 5), product('停售', { on_sale: false, term_days: 1_095 }),
  ];
  const needs: Needs = { amount: 10_000, available_in: null, needed_in: '6m', fluctuation: 'small' };

  test('一款都没有时才写；只差那一样的才算，等级、测评和停售不能放宽', () => {
    expect(find(shelf, buyer(), needs, AS_OF)).toMatchObject({ products: [], relax: [
      { need: 'amount', adds: ['一年，差起购'] }, { need: 'needed_in', adds: ['三年，差期限'] }, { need: 'fluctuation', adds: ['三级，差波动'] },
    ] });
    expect(find([product('活期'), ...shelf], buyer(), needs, AS_OF).relax).toEqual([]);
  });
  test('放宽了也没有的不写', () => {
    expect(find(shelf.slice(3), buyer(), needs, AS_OF).relax).toEqual([]);
    expect(find(shelf.slice(1, 2), buyer(), needs, AS_OF).relax).toEqual([{ need: 'needed_in', adds: ['三年，差期限'] }]);
  });
});

test('放在一起比的照问的先后。不能卖的只有名字和原因；只是不合这次的需要的，内容和原因都给', () => {
  const shelf = [wealth('90 天', 2, { term_days: 90 }), wealth('180 天', 2, { term_days: 180 }), wealth('四级', 4)];
  const { products } = compare(shelf, ['四级', '180 天', '90 天'], buyer(), { ...NOTHING, needed_in: '4m' }, AS_OF);
  expect(products.map((p) => p.name)).toEqual(['四级', '180 天', '90 天']);
  expect(products[0]).toEqual({ name: '四级', class: '理财产品', reasons: [{ bar: 'over_level', text: '4 级，超过客户的 3 级' }] });
  expect(products[1]).toMatchObject({ term_days: 180, ends_on: '2027-06-26', reasons: [{ bar: 'term', ends_on: '2027-06-26' }] });
  expect(products[2]).not.toHaveProperty('reasons');
});

test('活动类对应哪几类产品，和活动卖的那几款对得上。每一类能在主动联系时被挡掉的产品都写着', () => {
  const { campaigns, vocabulary: { classes } } = readSemantics();
  for (const { name, class: cls, sells } of campaigns) {
    const kinds = classes.get(cls)!.dealsIn.flatMap((c) => classes.get(c)!.descendants);
    const sold = PRODUCTS.filter((p) => sells.includes(p.name)).map((p) => p.productClass);
    expect(sold.filter((c) => !kinds.includes(c)), name).toEqual([]);
  }
  const avoided = new Set(campaigns.flatMap((c) => c.notAlongside));
  expect([...avoided].filter((c) => classes.get(c)!.dealsIn.length === 0)).toEqual([]);
});
