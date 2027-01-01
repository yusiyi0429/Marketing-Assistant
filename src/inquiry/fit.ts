// 哪几款产品能卖给这位客户，没有列进来的为什么。只算数，不查询。约定见实施计划第 16 节 M8“客户来问”。
import { FLUCTUATIONS, type Bar, type ComparedProducts, type FitProduct, type FoundProducts, type Needs, type UnfitProduct } from '../api.ts';
import { addDays, addSpan, yearsBetween } from '../dates.ts';
import { formatNumber } from '../rules/readback.ts';

/** 看客户的这几样。 */
export type Buyer = { level: number | null; /** 哪天做的测评。 */ assessed: string | null; born: string };
/** 库里的一款产品。not_alongside 是这一通讲的哪个活动写着不讲这类产品，没有的是空的。 */
export type Product = Omit<FitProduct, 'ends_on'> & { id: number; on_sale: boolean; not_alongside: string | null };
/** 钱哪天能动用，哪天要用。没有说多久要用的是空的。 */
type Dates = { from: string; by: string | null };
type Reason = UnfitProduct['reasons'][number];

/** 测评满 12 个月要重做，满一周年的当天就算，和 rules/policies/wealth_suitability.yaml 一致。 */
export const isExpired = (assessed: string, asOf: string): boolean => yearsBetween(assessed, asOf) >= 1;
/** 产品在几级以上，满 65 周岁的客户要走专门的流程。 */
const SENIOR = { age: 65, level: 4 };
const ADULT = 18;
/** 能接受小幅波动的，最高到几级。 */
const SMALL_UP_TO = 2;

/** 客户改了主意就能列进来的三样，各是哪一样需要。别的都不能放宽。 */
const RELAXABLE = { minimum: 'amount', term: 'needed_in', fluctuation: 'fluctuation' } as const satisfies Partial<Record<Bar, keyof Needs>>;
export const isRelaxable = (bar: Bar): bar is keyof typeof RELAXABLE => Object.hasOwn(RELAXABLE, bar);

/** 整得了的说成几万。 */
export const yuan = (n: number): string => (n >= 10_000 && n % 100 === 0 ? `${formatNumber(n / 10_000)} 万元` : `${formatNumber(n)} 元`);
const endOf = ({ term_days: term }: Pick<Product, 'term_days'>, { from }: Dates): string | null => (term === null ? null : addDays(from, term));

const when = (failed: boolean, bar: Bar, text: string): Reason[] => (failed ? [{ bar, text }] : []);

/** 存款不看等级、测评和年龄。理财和基金没有写等级的不当成存款：那样谁都能买。 */
function unsuitable({ risk_level: level, disclosure }: Pick<Product, 'risk_level' | 'disclosure'>, buyer: Buyer, asOf: string): Reason[] {
  if (level === null && disclosure === null) return [];
  const age = yearsBetween(buyer.born, asOf);
  return [
    ...when(buyer.level === null, 'no_level', '客户没有风险等级，要先做风险测评'),
    ...(buyer.level === null ? []
      : buyer.assessed === null ? when(true, 'expired', '查不到客户的测评日期，要重做风险测评')
        : when(isExpired(buyer.assessed, asOf), 'expired', '客户的风险测评满 12 个月了，要重做')),
    ...when(age < ADULT, 'minor', `客户未满 ${ADULT} 周岁，只能买存款`),
    ...(level === null ? when(true, 'over_level', '这款产品没有写风险等级，核对不了')
      : when(buyer.level !== null && level > buyer.level, 'over_level', `${level} 级，超过客户的 ${buyer.level} 级`)),
    ...when(age >= SENIOR.age && level !== null && level >= SENIOR.level, 'senior', `客户满 ${SENIOR.age} 周岁，${SENIOR.level} 级以上的要走专门的流程`),
  ];
}

/** 不合这次的需要。没有填的不拦。 */
function unmatched(product: Product, { amount, fluctuation }: Needs, dates: Dates): Reason[] {
  const { risk_level: level, min_amount: minimum } = product;
  const ends = endOf(product, dates);
  return [
    ...(level === null ? []
      : fluctuation === 'none' ? when(true, 'fluctuation', `${level} 级，客户说${FLUCTUATIONS.none}`)
        : when(fluctuation === 'small' && level > SMALL_UP_TO, 'fluctuation', `${level} 级，超过客户能接受的${FLUCTUATIONS.small}波动`)),
    ...(amount !== null && minimum !== null ? when(amount < minimum, 'minimum', `${yuan(minimum)}起购，客户有 ${yuan(amount)}`) : []),
    ...(dates.by !== null && ends !== null && ends > dates.by ? [{ bar: 'term' as const, text: `${ends} 到期，赶不上 ${dates.by} 用钱`, ends_on: ends }] : []),
  ];
}

/** 能不能卖给这位客户：在售，等级、测评和年龄都过。不看这次的需要。 */
export const refusals = (product: Pick<Product, 'on_sale' | 'risk_level' | 'disclosure'>, buyer: Buyer, asOf: string): Reason[] =>
  [...when(!product.on_sale, 'off_sale', '已经停售'), ...unsuitable(product, buyer, asOf)];

/** 没过的都写上，先后照 Bar 列的。 */
function reasonsOf(product: Product, buyer: Buyer, needs: Needs, dates: Dates, asOf: string): Reason[] {
  const refused = [
    ...refusals(product, buyer, asOf),
    ...when(product.not_alongside !== null, 'not_alongside', `这次在讲${product.not_alongside}，不讲这类产品`),
  ];
  // 不能卖的不给内容：期限和起购金额不能从原因里漏出去，助手知道了就介绍得了
  const vague: Partial<Record<Bar, string>> = { minimum: '客户的钱不够起购', term: '赶不上客户用钱' };
  const mismatched = unmatched(product, needs, dates);
  return refused.length === 0 ? mismatched : [...refused, ...mismatched.map(({ bar, text }) => ({ bar, text: vague[bar] ?? text }))];
}

const datesOf = ({ available_in: available, needed_in: needed }: Needs, asOf: string): Dates =>
  ({ from: available === null ? asOf : addSpan(asOf, available), by: needed === null ? null : addSpan(asOf, needed) });

const contentOf = (product: Product, dates: Dates): FitProduct => {
  const { name, class: kind, risk_level, term_days, min_amount, disclosure, campaigns } = product;
  return { name, class: kind, risk_level, term_days, min_amount, ends_on: endOf(product, dates), disclosure, campaigns };
};

/** 照三样需要找。期限短的在前，没有固定期限的最前，一样长的照产品目录的先后。 */
export function find(products: Product[], buyer: Buyer, needs: Needs, asOf: string): FoundProducts {
  const dates = datesOf(needs, asOf);
  const all = products.toSorted((a, b) => (a.term_days ?? 0) - (b.term_days ?? 0) || a.id - b.id)
    .map((product) => ({ product, reasons: reasonsOf(product, buyer, needs, dates, asOf) }));
  const fit = all.filter((p) => p.reasons.length === 0);
  const relax = fit.length > 0 ? [] : (Object.keys(RELAXABLE) as (keyof typeof RELAXABLE)[]).map((bar) => ({
    need: RELAXABLE[bar], adds: all.filter(({ reasons }) => reasons.length === 1 && reasons[0]!.bar === bar).map((p) => p.product.name),
  })).filter((r) => r.adds.length > 0);
  return {
    as_of: asOf, needs: { ...needs, available_on: dates.from, needed_by: dates.by },
    products: fit.map(({ product }) => contentOf(product, dates)),
    unfit: all.filter((p) => p.reasons.length > 0).map(({ product: { name, class: kind }, reasons }) => ({ name, class: kind, reasons })),
    relax,
  };
}

/** 几款放在一起比，照问的先后。不能卖的只给名字和原因；只是不合这次的需要的，内容照给，再写上原因。 */
export function compare(products: Product[], names: string[], buyer: Buyer, needs: Needs, asOf: string): ComparedProducts {
  const dates = datesOf(needs, asOf);
  return { products: names.map((name) => products.find((p) => p.name === name)!).map((product) => {
    const reasons = reasonsOf(product, buyer, needs, dates, asOf);
    if (reasons.length === 0) return contentOf(product, dates);
    return reasons.every((r) => isRelaxable(r.bar)) ? { ...contentOf(product, dates), reasons } : { name: product.name, class: product.class, reasons };
  }) };
}
