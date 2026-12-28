// 产品目录，固定不随机。productClass 是本体里的产品类名；大额存单直接归在 TimeDeposit 下。
const CATALOG = {
  DemandDeposit: ['活期储蓄存款', '活期一本通', '工资卡活期'],
  LumpSumDeposit: ['整存整取三个月', '整存整取六个月', '整存整取一年', '整存整取二年', '整存整取三年', '整存整取五年'],
  InstallmentDeposit: ['零存整取一年', '零存整取三年', '零存整取五年'],
  TimeDeposit: ['大额存单一年', '大额存单三年'],
  WealthProduct: ['稳健理财 30 天', '稳健理财 90 天', '稳健理财 180 天', '固收增强一年', '养老理财二年', '养老理财五年'],
  Fund: ['货币基金甲', '债券基金乙', '混合基金丙', '股票基金丁', '宽基指数基金戊', '养老目标基金己'],
  CreditCard: ['信用卡普卡', '信用卡金卡', '信用卡白金卡', '信用卡联名卡'],
} as const;

export type ProductClass = keyof typeof CATALOG;
export type Product = { id: number; productClass: ProductClass; name: string };

export const PRODUCTS: Product[] = Object.entries(CATALOG)
  .flatMap(([productClass, names]) => names.map((name) => ({ productClass: productClass as ProductClass, name })))
  .map((product, i) => ({ id: i + 1, ...product }));

export const productIds = (productClass: ProductClass): number[] =>
  PRODUCTS.filter((p) => p.productClass === productClass).map((p) => p.id);
