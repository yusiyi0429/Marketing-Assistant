// 20 个活动的口径和类级策略，照实施计划第 6.5 节手写成 SQL。
// 它和口径文件、规则生成器、本体都无关，是一份独立的参照：现在用来核对黄金客户的预期和合成数据的命中量，
// M1 用来核对 Ontop 圈出的人群。时间窗照业务说法直接写，不用第 8.3 节的折算办法。
import type { Client } from 'pg';

const AS_OF = '$1::date';
const AGE = `date_part('year', age(${AS_OF}, c.birth_date))`;
const DAYS_OPEN = `(${AS_OF} - c.open_date)`;
const TIME_DEPOSIT = `p.product_class IN ('TimeDeposit', 'LumpSumDeposit', 'InstallmentDeposit')`;
const cls = (name: string) => `p.product_class = '${name}'`;

const holds = (condition: string) =>
  `EXISTS (SELECT 1 FROM holding h JOIN product p USING (product_id) WHERE h.customer_id = c.customer_id AND ${condition})`;
const maturesWithin = (days: number) => `h.maturity_date - ${AS_OF} BETWEEN 0 AND ${days}`;
const demandTotal = `(SELECT coalesce(sum(h.amount), 0) FROM holding h JOIN product p USING (product_id)
  WHERE h.customer_id = c.customer_id AND ${cls('DemandDeposit')})`;
const phoneCalls = (days: number) =>
  `(SELECT count(*) FROM contact t WHERE t.customer_id = c.customer_id AND t.channel = 'phone' AND ${AS_OF} - t.contact_date < ${days})`;
const txn = (aggregate: string, kind: string, days: number) =>
  `(SELECT ${aggregate} FROM txn t WHERE t.customer_id = c.customer_id AND t.kind = '${kind}' AND ${AS_OF} - t.txn_date < ${days})`;
const monthStart = `date_trunc('month', ${AS_OF})`;

// 具名客群
const nearMaturity = holds(`${TIME_DEPOSIT} AND ${maturesWithin(30)}`);
const payroll = `${txn('count(*)', 'payroll', 60)} > 0`;
const affluent = `(SELECT avg(a.avg_aum) FROM asset_monthly a WHERE a.customer_id = c.customer_id
  AND a.month >= ${monthStart} - INTERVAL '3 months' AND a.month < ${monthStart}) >= 500000`;

// 类级策略。风险等级为空时比较的结果是空，按不允许处理
const service = 'NOT c.marketing_opt_out';
const wealth = (minRisk: number) => `${service} AND c.risk_level >= ${minRisk} AND ${phoneCalls(30)} < 2`;
const deposit = `${service} AND ${phoneCalls(30)} < 3`;
const card = `${service} AND ${AGE} BETWEEN 18 AND 60 AND ${phoneCalls(30)} < 2`;

export const ORACLE: Record<string, { eligible: string; allowed: string }> = {
  PensionWeek: { eligible: `${AGE} >= 55 AND ${nearMaturity}`, allowed: wealth(2) },
  PensionAccountGift: { eligible: `${AGE} BETWEEN 30 AND 59 AND ${payroll}`, allowed: wealth(2) },
  IdleCashToWealth: { eligible: `${demandTotal} >= 100000 AND NOT ${holds(cls('WealthProduct'))}`, allowed: wealth(2) },
  WealthMaturityRenewal: { eligible: holds(`${cls('WealthProduct')} AND ${maturesWithin(15)}`), allowed: wealth(2) },
  AffluentWealthInvite: { eligible: affluent, allowed: wealth(3) },
  FundAutoInvest: { eligible: `${AGE} BETWEEN 25 AND 45 AND NOT ${holds(cls('Fund'))}`, allowed: wealth(3) },
  FundTopUp: { eligible: `${holds(cls('Fund'))} AND ${txn('count(*)', 'fund_purchase', 90)} = 0`, allowed: wealth(3) },
  LargeCertificate: { eligible: `${demandTotal} >= 200000`, allowed: deposit },
  TimeDepositRenewal: { eligible: nearMaturity, allowed: deposit },
  PayrollTimeDeposit: { eligible: `${payroll} AND NOT ${holds(TIME_DEPOSIT)}`, allowed: deposit },
  NewCustomerDeposit: { eligible: `${DAYS_OPEN} < 90 AND NOT ${holds(TIME_DEPOSIT)}`, allowed: deposit },
  SeniorDepositCare: { eligible: `(${AGE} >= 60 OR c.risk_level = 1)`, allowed: deposit },
  FirstCardOffer: { eligible: `NOT ${holds(cls('CreditCard'))} AND ${payroll}`, allowed: card },
  CardInstallment: { eligible: `${holds(cls('CreditCard'))} AND ${txn('coalesce(sum(t.amount), 0)', 'card_spend', 30)} >= 5000`, allowed: card },
  CardReactivation: { eligible: `${holds(cls('CreditCard'))} AND ${txn('count(*)', 'card_spend', 90)} = 0`, allowed: card },
  PlatinumUpgrade: { eligible: `${holds(cls('CreditCard'))} AND ${affluent}`, allowed: card },
  FrequentSpenderCashback: { eligible: `${txn('count(*)', 'card_spend', 30)} >= 5`, allowed: card },
  PayrollBenefits: { eligible: `${payroll} AND ${DAYS_OPEN} >= 365`, allowed: service },
  WealthCheckup: {
    eligible: `EXISTS (SELECT 1 FROM asset_monthly a WHERE a.customer_id = c.customer_id
      AND a.month = ${monthStart} - INTERVAL '1 month' AND a.avg_aum >= 200000) AND ${phoneCalls(90)} = 0`,
    allowed: service,
  },
  DormantWakeup: {
    eligible: `${DAYS_OPEN} >= 365 AND NOT EXISTS (SELECT 1 FROM txn t WHERE t.customer_id = c.customer_id AND ${AS_OF} - t.txn_date < 180)`,
    allowed: service,
  },
};

export type Verdict = { customer_id: string; eligible: boolean; allowed: boolean };

/** 一批客户在某个活动上的两层判定。算不出来（用到的值为空）按不满足处理。 */
export async function judge(client: Client, asOf: string, campaign: string, fromCustomerId: number): Promise<Verdict[]> {
  const { eligible, allowed } = ORACLE[campaign]!;
  const { rows } = await client.query<Verdict>(
    `SELECT c.customer_id, coalesce(${eligible}, false) AS eligible, coalesce(${allowed}, false) AS allowed
     FROM customer c WHERE c.customer_id >= $2`,
    [asOf, fromCustomerId],
  );
  return rows;
}

/** 随机生成的客户里，资格满足的人数和最终适合的人数。 */
export async function countMatches(client: Client, asOf: string, campaign: string): Promise<{ eligible: number; suitable: number }> {
  const { eligible, allowed } = ORACLE[campaign]!;
  const { rows } = await client.query<{ eligible: number; suitable: number }>(
    `SELECT count(*)::int AS eligible, (count(*) FILTER (WHERE ${allowed}))::int AS suitable
     FROM customer c WHERE c.customer_id < 900000001 AND ${eligible}`,
    [asOf],
  );
  return rows[0]!;
}
