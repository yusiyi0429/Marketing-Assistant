// 集成测试共用的几样东西。
import { expect } from 'vitest';

declare module 'vitest' {
  interface TaskMeta {
    /** 圈出了多少人，写进规则回归的报告（evals/rules.ts）。 */
    customers?: number;
  }
}

export { inParallel } from '../../src/parallel.ts';
export { customersFrom } from '../../src/sparql.ts';
export { temporaryDatabase } from '../../src/synth/temporary.ts';

/** 两边圈出的客户必须相同。对不上时只列差集的前 5 个，不把整个名单打出来。 */
export function expectSameCustomers(actual: string[], expected: string[], what = ''): void {
  const [a, b] = [new Set(actual), new Set(expected)];
  const extra = [...a].filter((id) => !b.has(id));
  const missing = [...b].filter((id) => !a.has(id));
  expect({ 人数: a.size, 多圈: extra.length, 漏圈: missing.length, 例子: [...extra.slice(0, 5), ...missing.slice(0, 5)] }, what)
    .toEqual({ 人数: b.size, 多圈: 0, 漏圈: 0, 例子: [] });
}

/** 从活动文档采纳的，库里还没有数据：产品目录里没有这样归类的，客户的下级没有写判定条件，别的没有绑定。按名字排好。 */
export const NAMED_ONLY = {
  products: [
    'BondFund', 'CashManagementProduct', 'CoBrandedCreditCard', 'FixedIncomePlusProduct', 'GoldCreditCard', 'HybridFund',
    'MoneyMarketFund', 'NegotiableCertificateOfDeposit', 'PensionTargetFund', 'PensionWealthProduct', 'PlatinumCreditCard', 'StandardCreditCard',
  ],
  others: [
    'BillInstallment', 'CardSpendingCredit', 'CreditCardHolder', 'DemandDepositCustomer', 'DormantCustomer', 'FundAIP', 'FundCustomer', 'HighFrequencySpender',
    'InstantDiscount', 'NearRetirementCustomer', 'NewCustomer', 'PersonalPensionAccount', 'SeniorCustomer', 'WealthProductMaturityCustomer', 'YoungCustomer',
  ],
};
