// 产品目录，固定不随机。productClass 是本体里的产品类名；大额存单直接归在 TimeDeposit 下。
// 各列依次是名称、期限（天）、起购金额、风险等级，没有的不写。实施计划第 16 节 M8 定的。
type Entry = [name: string, termDays?: number | null, minAmount?: number, riskLevel?: number];
const CATALOG = {
  DemandDeposit: [['活期储蓄存款'], ['活期一本通'], ['工资卡活期']],
  LumpSumDeposit: [
    ['整存整取三个月', 90], ['整存整取六个月', 180], ['整存整取一年', 365], ['整存整取二年', 730], ['整存整取三年', 1_095], ['整存整取五年', 1_825],
  ],
  InstallmentDeposit: [['零存整取一年', 365], ['零存整取三年', 1_095], ['零存整取五年', 1_825]],
  TimeDeposit: [['大额存单一年', 365, 200_000], ['大额存单三年', 1_095, 200_000]],
  WealthProduct: [
    ['稳健理财 30 天', 30, 10_000, 2], ['稳健理财 90 天', 90, 10_000, 2], ['稳健理财 180 天', 180, 10_000, 2],
    ['固收增强一年', 365, 10_000, 3], ['养老理财二年', 730, 10_000, 2], ['养老理财五年', 1_825, 10_000, 2],
  ],
  Fund: [
    ['货币基金甲', null, 1_000, 1], ['债券基金乙', null, 1_000, 2], ['混合基金丙', null, 1_000, 3],
    ['股票基金丁', null, 1_000, 4], ['宽基指数基金戊', null, 1_000, 4], ['养老目标基金己', null, 1_000, 3],
  ],
  CreditCard: [['信用卡普卡'], ['信用卡金卡'], ['信用卡白金卡'], ['信用卡联名卡']],
} as const satisfies Record<string, Entry[]>;
const DISCONTINUED: string[] = ['零存整取五年'];

export type ProductClass = keyof typeof CATALOG;
export type Product = {
  id: number; productClass: ProductClass; name: string; termDays: number | null; minAmount: number | null; riskLevel: number | null; onSale: boolean;
};

export const PRODUCTS: Product[] = Object.entries<readonly Readonly<Entry>[]>(CATALOG)
  .flatMap(([productClass, entries]) => entries.map(([name, termDays = null, minAmount = null, riskLevel = null]) =>
    ({ productClass: productClass as ProductClass, name, termDays, minAmount, riskLevel, onSale: !DISCONTINUED.includes(name) })))
  .map((product, i) => ({ id: i + 1, ...product }));

export const productIds = (productClass: ProductClass): number[] =>
  PRODUCTS.filter((p) => p.productClass === productClass).map((p) => p.id);
