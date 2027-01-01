// 20 个活动的口径和类级策略，照实施计划第 6.5 节手写成 SQL。
// 它和口径文件、规则生成器、本体都无关，是一份独立的参照：现在用来核对黄金客户的预期和合成数据的命中量，
// M1 用来核对 Ontop 圈出的人群。时间窗照业务说法直接写，不用第 8.3 节的折算办法。客户来问时哪几款能买，也照第 16 节 M8 手写在最后。
import type { Client } from 'pg';
import type { Needs } from '../src/api.ts';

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
const phoneCalls = (days: number, which = 'true') =>
  `(SELECT count(*) FROM contact t WHERE t.customer_id = c.customer_id AND t.channel = 'phone' AND ${AS_OF} - t.contact_date < ${days} AND ${which})`;
/** 接通了的才算打扰过。 */
const answeredCalls = phoneCalls(30, 't.connected');
const txn = (aggregate: string, kind: string, days: number) =>
  `(SELECT ${aggregate} FROM txn t WHERE t.customer_id = c.customer_id AND t.kind = '${kind}' AND ${AS_OF} - t.txn_date < ${days})`;
const monthStart = `date_trunc('month', ${AS_OF})`;

// 具名客群
const nearMaturity = holds(`${TIME_DEPOSIT} AND ${maturesWithin(30)}`);
const payroll = `${txn('count(*)', 'payroll', 60)} > 0`;
const affluent = `(SELECT avg(a.avg_aum) FROM asset_monthly a WHERE a.customer_id = c.customer_id
  AND a.month >= ${monthStart} - INTERVAL '3 months' AND a.month < ${monthStart}) >= 500000`;
const cardHolder = holds(cls('CreditCard'));
const dormant = `${DAYS_OPEN} >= 365 AND NOT EXISTS (SELECT 1 FROM txn t WHERE t.customer_id = c.customer_id AND ${AS_OF} - t.txn_date < 180)`;
/** 每个客群的人要满足什么，写法同上，客户表叫 c。有的用不到基准日，$1 要在别处出现一次。 */
export const SEGMENTS: Record<string, string> = {
  NearMaturityTimeDepositCustomer: nearMaturity,
  PayrollCustomer: payroll,
  AffluentCustomer: affluent,
  CreditCardHolder: cardHolder,
  HighFrequencySpender: `${cardHolder} AND ${txn('count(*)', 'card_spend', 30)} >= 5`,
  FundCustomer: holds(cls('Fund')),
  YoungCustomer: `${AGE} BETWEEN 25 AND 45`,
  NewCustomer: `${DAYS_OPEN} < 90`,
  WealthProductMaturityCustomer: holds(`${cls('WealthProduct')} AND ${maturesWithin(15)}`),
  DormantCustomer: dormant,
  SeniorCustomer: `${AGE} >= 60`,
  NearRetirementCustomer: `${AGE} >= 55 AND ${nearMaturity}`,
};

// 类级策略，两层分开写：suitability 是适不适合，contact 是能不能主动联系。风险等级、测评日期为空时比较的结果是空，按不允许处理
const adult = `${AGE} >= 18`;
const reachable = `NOT c.marketing_opt_out AND ${adult}`;
/** 最后一条采纳、婉拒或约时间里，近 90 天内采纳或婉拒过这个活动的，先不联系。没有记日期的不算。 */
const notJustAnswered = (campaign: string) => `NOT coalesce((SELECT f.outcome <> 'callback' AND ${AS_OF} - f.feedback_date < 90 FROM feedback f
  WHERE f.customer_id = c.customer_id AND f.campaign = '${campaign}' AND f.outcome <> 'not_mentioned' ORDER BY f.feedback_id DESC LIMIT 1), false)`;
const service = { suitability: 'true', contact: reachable };
const wealth = (minRisk: number) => ({
  suitability: `c.risk_level >= ${minRisk} AND date_part('year', age(${AS_OF}, c.assessment_date)) < 1 AND ${adult}`,
  contact: `${reachable} AND ${answeredCalls} < 2`,
});
const deposit = { suitability: 'true', contact: `${reachable} AND ${answeredCalls} < 3` };
const card = { suitability: `${AGE} BETWEEN 18 AND 60`, contact: `${reachable} AND ${answeredCalls} < 2` };

type Expected = { eligible: string; suitability: string; contact: string };
const CAMPAIGNS: Record<string, Expected> = {
  PensionWeek: { eligible: `${AGE} >= 55 AND ${nearMaturity}`, ...wealth(2) },
  PensionAccountGift: { eligible: `${AGE} BETWEEN 30 AND 59 AND ${payroll}`, ...wealth(2) },
  IdleCashToWealth: { eligible: `${demandTotal} >= 100000 AND NOT ${holds(cls('WealthProduct'))}`, ...wealth(2) },
  WealthMaturityRenewal: { eligible: holds(`${cls('WealthProduct')} AND ${maturesWithin(15)}`), ...wealth(2) },
  AffluentWealthInvite: { eligible: affluent, ...wealth(3) },
  FundAutoInvest: { eligible: `${AGE} BETWEEN 25 AND 45 AND NOT ${holds(cls('Fund'))}`, ...wealth(3) },
  FundTopUp: { eligible: `${holds(cls('Fund'))} AND ${txn('count(*)', 'fund_purchase', 90)} = 0`, ...wealth(3) },
  LargeCertificate: { eligible: `${demandTotal} >= 200000`, ...deposit },
  TimeDepositRenewal: { eligible: nearMaturity, ...deposit },
  PayrollTimeDeposit: { eligible: `${payroll} AND NOT ${holds(TIME_DEPOSIT)}`, ...deposit },
  NewCustomerDeposit: { eligible: `${DAYS_OPEN} < 90 AND NOT ${holds(TIME_DEPOSIT)}`, ...deposit },
  SeniorDepositCare: { eligible: `(${AGE} >= 60 OR c.risk_level = 1)`, ...deposit },
  FirstCardOffer: { eligible: `NOT ${holds(cls('CreditCard'))} AND ${payroll}`, ...card },
  CardInstallment: { eligible: `${holds(cls('CreditCard'))} AND ${txn('coalesce(sum(t.amount), 0)', 'card_spend', 30)} >= 5000`, ...card },
  CardReactivation: { eligible: `${holds(cls('CreditCard'))} AND ${txn('count(*)', 'card_spend', 90)} = 0`, ...card },
  PlatinumUpgrade: { eligible: `${holds(cls('CreditCard'))} AND NOT ${holds("p.product_name = '信用卡白金卡'")} AND ${affluent}`, ...card },
  FrequentSpenderCashback: { eligible: `${txn('count(*)', 'card_spend', 30)} >= 5`, ...card },
  PayrollBenefits: { eligible: `${payroll} AND ${DAYS_OPEN} >= 365`, ...service },
  WealthCheckup: {
    eligible: `EXISTS (SELECT 1 FROM asset_monthly a WHERE a.customer_id = c.customer_id
      AND a.month = ${monthStart} - INTERVAL '1 month' AND a.avg_aum >= 200000) AND ${phoneCalls(90)} = 0`,
    ...service,
  },
  DormantWakeup: { eligible: dormant, ...service },
};
export const ORACLE: Record<string, Expected> = Object.fromEntries(
  Object.entries(CAMPAIGNS).map(([campaign, sql]) => [campaign, { ...sql, contact: `${sql.contact} AND ${notJustAnswered(campaign)}` }]));

/** 适合的客户要满足什么；能联系的再加一层。写成 WHERE 里的条件，客户表叫 c。 */
export const suitableSql = (campaign: string) => `(${ORACLE[campaign]!.eligible}) AND (${ORACLE[campaign]!.suitability})`;
export const contactableSql = (campaign: string) => `${suitableSql(campaign)} AND (${ORACLE[campaign]!.contact})`;

export type Verdict = { customer_id: string; eligible: boolean; allowed: boolean };

/** 一批客户在某个活动上，自己的资格和两层策略各过没过。算不出来（用到的值为空）按不满足处理。 */
export async function judge(client: Client, asOf: string, campaign: string, fromCustomerId: number): Promise<Verdict[]> {
  const { eligible, suitability, contact } = ORACLE[campaign]!;
  const { rows } = await client.query<Verdict>(
    `SELECT c.customer_id, coalesce(${eligible}, false) AS eligible, coalesce(${suitability} AND ${contact}, false) AS allowed
     FROM customer c WHERE c.customer_id >= $2`,
    [asOf, fromCustomerId],
  );
  return rows;
}

/** 随机生成的客户里，适合的人数和能联系的人数。 */
export async function countMatches(client: Client, asOf: string, campaign: string): Promise<{ suitable: number; contactable: number }> {
  const { rows } = await client.query<{ suitable: number; contactable: number }>(
    `SELECT count(*)::int AS suitable, (count(*) FILTER (WHERE ${ORACLE[campaign]!.contact}))::int AS contactable
     FROM customer c WHERE c.customer_id < 900000001 AND ${suitableSql(campaign)}`,
    [asOf],
  );
  return rows[0]!;
}

// ---------- 客户来问：哪几款产品能买，没过的是哪几条，挂着哪几个活动 ----------

/** 卖产品的活动，各卖哪几款，照第 16 节 M8 的表。信用卡不在里面。 */
const SELLS: Record<string, string[]> = {
  PensionWeek: ['养老理财二年', '养老理财五年'],
  IdleCashToWealth: ['稳健理财 30 天'],
  WealthMaturityRenewal: ['稳健理财 30 天', '稳健理财 90 天', '稳健理财 180 天'],
  AffluentWealthInvite: ['固收增强一年'],
  FundAutoInvest: ['货币基金甲', '债券基金乙', '混合基金丙', '养老目标基金己'],
  FundTopUp: ['货币基金甲', '债券基金乙', '混合基金丙', '养老目标基金己'],
  LargeCertificate: ['大额存单一年', '大额存单三年'],
  TimeDepositRenewal: ['整存整取一年', '整存整取二年', '整存整取三年', '整存整取五年'],
  PayrollTimeDeposit: ['整存整取一年'],
  NewCustomerDeposit: ['整存整取三个月', '整存整取六个月', '整存整取一年', '整存整取二年', '整存整取三年', '整存整取五年'],
};
/** 限名额的活动，全行共用。 */
const QUOTA: Record<string, number> = { AffluentWealthInvite: 600, LargeCertificate: 1_200 };

/** 哪位客户，哪天来问，填了哪几样。 */
export type Asked = Needs & { customer_id: string; as_of: string };
/** 26d、6m、1y 换成 PostgreSQL 的时间段，没有填的是空的。加整月时那个月没有这一天的，它也取月底。 */
const interval = (column: string) => `CASE WHEN ${column} IS NOT NULL THEN make_interval(
  days => CASE WHEN right(${column}, 1) = 'd' THEN left(${column}, -1)::int ELSE 0 END,
  months => CASE WHEN right(${column}, 1) = 'm' THEN left(${column}, -1)::int ELSE 0 END,
  years => CASE WHEN right(${column}, 1) = 'y' THEN left(${column}, -1)::int ELSE 0 END) END`;
const barred = (bar: string, condition: string) => `CASE WHEN ${condition} THEN '${bar}' END`;
const INVESTMENT = "p.product_class IN ('WealthProduct', 'Fund')";
const age = (date: string) => `date_part('year', age(a.as_of, ${date}))`;

/** 每一问、每一款（没有信用卡）没过的条，和买了哪天到期。n 是第几问，从 0 起。 */
export async function judgeProducts(client: Client, asked: Asked[]): Promise<{ n: number; product: string; bars: string[]; ends_on: string | null }[]> {
  const { rows } = await client.query(
    `WITH asked AS (
       SELECT (n - 1)::int AS n, (q->>'customer_id')::bigint AS customer_id, (q->>'as_of')::date AS as_of, (q->>'amount')::numeric AS amount, q->>'fluctuation' AS fluctuation,
         ((q->>'as_of')::date + coalesce(${interval("(q->>'available_in')")}, INTERVAL '0'))::date AS starts, ((q->>'as_of')::date + ${interval("(q->>'needed_in')")})::date AS needed_by
       FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS e (q, n))
     SELECT a.n, p.product_name AS product, to_char(a.starts + p.term_days, 'YYYY-MM-DD') AS ends_on, array_remove(ARRAY[
       ${[
    barred('off_sale', 'NOT p.on_sale'),
    barred('no_level', `${INVESTMENT} AND c.risk_level IS NULL`),
    barred('expired', `${INVESTMENT} AND c.risk_level IS NOT NULL AND (c.assessment_date IS NULL OR ${age('c.assessment_date')} >= 1)`),
    barred('minor', `${INVESTMENT} AND ${age('c.birth_date')} < 18`),
    barred('over_level', `${INVESTMENT} AND p.risk_level > c.risk_level`),
    barred('senior', `${INVESTMENT} AND p.risk_level >= 4 AND ${age('c.birth_date')} >= 65`),
    barred('fluctuation', `${INVESTMENT} AND (a.fluctuation = 'none' OR (a.fluctuation = 'small' AND p.risk_level > 2))`),
    barred('minimum', 'a.amount < p.min_amount'),
    barred('term', 'a.starts + p.term_days > a.needed_by'),
  ].join(',\n       ')}], NULL) AS bars
     FROM asked a JOIN customer c USING (customer_id) CROSS JOIN product p WHERE p.product_class <> 'CreditCard' ORDER BY a.n, p.product_id`, [JSON.stringify(asked)]);
  return rows;
}

/** 这批客户买哪一款时，能一起说哪几个活动：适合，名额还有，没有谢绝营销。写成“客户号 产品 活动”。 */
export async function offeredWith(client: Client, asOf: string, customers: string[]): Promise<string[]> {
  const found: string[] = [];
  for (const [campaign, products] of Object.entries(SELLS)) {
    const left = `(SELECT count(*) FROM last_answer WHERE campaign = '${campaign}' AND outcome = 'accepted') < ${QUOTA[campaign] ?? "'Infinity'::float8"}`;
    const { rows } = await client.query<{ customer_id: string }>(
      `SELECT c.customer_id FROM customer c WHERE c.customer_id = ANY ($2) AND ${AS_OF} IS NOT NULL AND NOT c.marketing_opt_out AND ${left} AND ${suitableSql(campaign)}`, [asOf, customers]);
    found.push(...rows.flatMap((r) => products.map((p) => `${r.customer_id} ${p} ${campaign}`)));
  }
  return found.sort();
}
