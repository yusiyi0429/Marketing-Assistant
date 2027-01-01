// 三样需要和产品怎么写、怎么读。日子由服务从基准日往后数，这里只管把填的变成 26d、6m、1y，和念出来。
import { FLUCTUATIONS, type Customer, type FitProduct, type FoundProducts, type Needs, type UnfitProduct } from '../../src/api.ts';
import { daysBetween, SPAN } from '../../src/dates.ts';
import { dayOf, fullDayOf, yuan } from './format.ts';

const numbers = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
/** 说得出口的写法：130000 写成 13 万，零头多的照原样写。 */
export const amountText = (amount: number): string => (amount >= 10_000 && amount % 100 === 0 ? `${numbers.format(amount / 10_000)} 万` : numbers.format(amount));

const UNITS = { '': 1, 万: 10_000, w: 10_000, 亿: 100_000_000 };
/** 读填的金额，单位是元：13 万、5.2万、130,000 元都认。认不出来的、不是正数的、一万亿以上存不下的是空的。 */
export function amountFrom(text: string): number | null {
  const [, digits, unit] = /^(\d+(?:\.\d+)?)(万|w|亿|)元?$/.exec(text.normalize('NFKC').toLowerCase().replace(/[\s,]/g, '')) ?? [];
  const amount = Math.round(Number(digits) * UNITS[unit as keyof typeof UNITS] * 100) / 100;
  return amount > 0 && amount < 1e12 ? amount : null;
}

export const SPAN_UNITS = { d: '天', m: '个月', y: '年' } as const;
export type SpanUnit = keyof typeof SPAN_UNITS;
/** 写成 45d、8m、3y。0 和太大写不下的是空的。 */
export const spanOf = (n: number, unit: SpanUnit): string | null => (n > 0 && SPAN.test(`${n}${unit}`) ? `${n}${unit}` : null);
/** 多久要用，最常说的几种。 */
export const SPANS = { '1m': '一个月', '3m': '三个月', '6m': '半年', '1y': '一年', '2y': '两年', '5y': '五年' } as const;

export const partsOf = (span: string): { n: number; unit: SpanUnit } => ({ n: Number(span.slice(0, -1)), unit: span.at(-1) as SpanUnit });
/** 整年写成几个月的，和写成几年的是一回事。 */
export function tidy(span: string): string {
  const { n, unit } = partsOf(span);
  return unit === 'm' && n % 12 === 0 ? `${n / 12}y` : span;
}
/** 念出来：半年，8 个月，45 天。 */
export function spanText(span: string): string {
  const { n, unit } = partsOf(span);
  return SPANS[tidy(span) as keyof typeof SPANS] ?? `${n} ${SPAN_UNITS[unit]}`;
}
/** 说的是哪天，换成从基准日往后几天。不在以后的、太远了写不下的是空的。 */
export const spanUntil = (asOf: string, date: string): string | null => (date > asOf ? spanOf(daysBetween(asOf, date), 'd') : null);

/** 30 天内到期、可以拿来买别的一笔。at 是客户名下的第几笔。 */
export type Maturing = { at: number; name: string; amount: number; due_in: number };
export const maturingIn = (holdings: Customer['holdings']): Maturing[] =>
  holdings.flatMap(({ name, amount, due_in }, at) => (amount !== null && due_in !== null && due_in >= 0 && due_in <= 30 ? [{ at, name, amount, due_in }] : []));
/** 几天后到手。今天就到的，和手上的钱一样，不用写。 */
export const availableIn = ({ due_in }: Maturing): string | null => (due_in === 0 ? null : `${due_in}d`);
/** 现在填的钱是哪一笔来的。picked 是点过的那一笔；没有点过的、助手填的，看到手的日子和金额对得上哪一笔。都对不上的是空的。 */
export function sourceOf(maturing: Maturing[], { amount, available_in: available }: Needs, picked: number | null): Maturing | null {
  const same = maturing.filter((m) => availableIn(m) === available && (available !== null || m.amount === amount));
  return same.find((m) => m.at === picked) ?? same.find((m) => m.amount === amount) ?? (available !== null && same.length === 1 ? same[0]! : null);
}

/** 理财和基金都不列的，说清为什么。照常列的是空的。 */
export const barredBy = ({ age, risk_level: level, assessed_days_ago: ago, assessment_expired: expired }: Customer): string | null => (age < 18 ? '未满 18 周岁，只列存款'
  : level === null ? '没有风险等级，理财和基金都不列，要先做风险测评'
    : ago === null ? '查不到风险测评的日期，理财和基金都不列，要先重做测评'
      : expired ? `风险测评是 ${ago} 天前做的，过期了，理财和基金都不列，要先重做测评` : null);

/** 能卖什么受的限制。没有限制的是空的。65 周岁和 4 级照 src/inquiry/fit.ts。 */
export const limitOf = (customer: Customer): string | null => barredBy(customer) ?? (customer.age >= 65 && customer.risk_level! >= 4 ? '满 65 周岁，4 级以上的走专门流程' : null);
/** 名下活期合计。接口给的每一笔没有写是哪一类，活期的三款产品名字里都有“活期”。 */
export const demandIn = (holdings: Customer['holdings']): number => holdings.reduce((sum, { name, amount }) => sum + (name.includes('活期') ? amount ?? 0 : 0), 0);

/** 这一次照什么找的，念成一句。 */
export function needsText({ amount, available_in: available, available_on: on, needed_in: span, fluctuation }: FoundProducts['needs']): string {
  const parts = [amount !== null && `${amountText(amount)}元`, available !== null && `${dayOf(on)}到手`, span !== null && `${spanText(span)}内要用`, fluctuation !== null && (fluctuation === 'none' ? '不能亏' : `波动${FLUCTUATIONS[fluctuation]}`)];
  return parts.filter((part) => part !== false).join('，') || '不限条件';
}

const termText = ({ term_days: days }: FitProduct): string => (days === null ? '不固定' : `${days.toLocaleString('zh-CN')} 天`);
const minimumText = ({ min_amount: min }: FitProduct): string => (min === null ? '不限' : yuan(min));
export const levelText = ({ risk_level: level }: FitProduct): string => (level === null ? '不分级' : `${level} 级`);
const contentText = (product: FitProduct): string => [product.ends_on === null ? '期限不固定' : `${termText(product)}，${fullDayOf(product.ends_on)}到期`, product.min_amount === null ? '起购不限' : `${minimumText(product)}起购`, levelText(product)].join('，');
/** 一款产品念成一句：内容，再是没有列进来的原因。不能卖给客户的，服务只给原因；只是不合这次的需要的，两样都给。 */
export const productText = (product: FitProduct | UnfitProduct): string =>
  [...('term_days' in product ? [contentText(product)] : []), ...('reasons' in product ? product.reasons.map((r) => r.text) : [])].join('；');
