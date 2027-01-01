// 写法对账：口径文件里能写的每种条件，由生成器写成规则、独立查询和证据查询，圈出的客户都要和手写 SQL 相同。
// 每条用例三样东西：中文回读、条件、SQL。SQL 照回读的意思手写，不看生成的查询。
// 新加一种写法，先在这里加一条，通过了才能用在口径里。
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client } from 'pg';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { stringify } from 'yaml';
import { BUILD_DIR, ONTOLOGY_DIR } from '../../src/config.ts';
import { evidence } from '../../src/engine/evaluate.ts';
import { stackOn, startOntop, stopJava } from '../../src/engine/processes.ts';
import type { ActiveRun } from '../../src/engine/release.ts';
import { compileRules } from '../../src/rules/compile.ts';
import { generate } from '../../src/rules/generate.ts';
import { parseRules } from '../../src/rules/load.ts';
import { MANAGER_ID } from '../../src/rules/render.ts';
import type { Call, Condition, Group, Op, Scalar } from '../../src/rules/schema.ts';
import type { Campaign, Policy } from '../../src/semantic/campaigns.ts';
import { loadSemantics, type Semantics } from '../../src/semantic/semantics.ts';
import { readTree } from '../fixtures.ts';
import { customersFrom, expectSameCustomers, inParallel, temporaryDatabase } from './helpers.ts';

const AS_OF = '2026-12-28';

// ---------- 条件 ----------

const is = (path: string, op: Op, value: Scalar | Scalar[]) => ({ path, op, value });
const product = (name: string) => ({ path: 'ofProduct', is_a: name });
/** 函数引用读进来就展开，编译的时候没有这一种，所以类型里也没有。 */
type Item = Condition | Call;
const all = (...items: Item[]): Group => ({ all: items as Condition[] });
const any = (...items: Item[]): Group => ({ any: items as Condition[] });
const named = (name: string, params: Record<string, number>, op: Op, value: Scalar): Call => ({ function: name, with: params, op, value });
const exists = (link: string, ...items: Condition[]): Condition => ({ exists: { link, where: all(...items) } });
const notExists = (link: string, ...items: Condition[]): Condition => ({ not_exists: { link, where: all(...items) } });
const phoneWithin = (days: number) => ({ link: 'hasContact', where: all(is('channel', '=', 'phone'), is('daysSinceContact', '<', days)) });
const demand = { link: 'holds', path: 'amount', where: all(product('DemandDeposit')) };
const aboutThis: Condition = { path: 'answerAbout', op: '=', value_from: 'campaign' };
const answeredIn = (days: number) => [is('answer', 'in', ['accepted', 'declined']), is('daysSinceAnswer', '<', days)];
const recentAum = { link: 'hasMonthlyAsset', path: 'avgAum', where: all(is('monthsAgo', 'between', [1, 3])) };

// ---------- SQL，都是 customer c 上的条件，算不出来按不满足 ----------

const D = `DATE '${AS_OF}'`;
/** 正在判断的活动。用到时换成 Form<第几条>。 */
const THIS = '{campaign}';
const AGE = `date_part('year', age(${D}, c.birth_date))`;
const classes = (...names: string[]) => `p.product_class IN (${names.map((n) => `'${n}'`).join(', ')})`;
const TIME_DEPOSIT = classes('TimeDeposit', 'LumpSumDeposit', 'InstallmentDeposit');
const MATURING = `${TIME_DEPOSIT} AND h.maturity_date - ${D} BETWEEN 0 AND 30`;
const PLATINUM = "p.product_name = '信用卡白金卡'";
const holdings = (select: string, where = 'true') =>
  `(SELECT ${select} FROM holding h JOIN product p USING (product_id) WHERE h.customer_id = c.customer_id AND ${where})`;
const contacts = (select: string, where = 'true') => `(SELECT ${select} FROM contact t WHERE t.customer_id = c.customer_id AND ${where})`;
const txns = (select: string, where = 'true') => `(SELECT ${select} FROM txn t WHERE t.customer_id = c.customer_id AND ${where})`;
const assets = (select: string, where = 'true') => `(SELECT ${select} FROM asset_monthly a WHERE a.customer_id = c.customer_id AND ${where})`;
const MONTHS_AGO = `((date_part('year', ${D}) - date_part('year', a.month)) * 12 + date_part('month', ${D}) - date_part('month', a.month))`;
const calls = (days: number) => contacts('count(*)', `t.channel = 'phone' AND ${D} - t.contact_date < ${days}`);
/** 没有打通的不算。 */
const answeredCalls = (days: number) => contacts('count(*)', `t.channel = 'phone' AND t.connected AND ${D} - t.contact_date < ${days}`);
/** 一位客户对一个活动最后的那条答复。未提及的不算答复。campaign 默认是正在判断的那个活动。 */
const answers = (where: string, campaign = `f.campaign = '${THIS}'`) => `EXISTS (
  SELECT 1 FROM (SELECT DISTINCT ON (f.campaign) f.outcome, f.feedback_date FROM feedback f
    WHERE f.customer_id = c.customer_id AND ${campaign} AND f.outcome <> 'not_mentioned' ORDER BY f.campaign, f.feedback_id DESC) a WHERE ${where})`;
const RECENT = `a.outcome IN ('accepted', 'declined') AND ${D} - a.feedback_date < 90`;
const demandTotal = holdings('coalesce(sum(h.amount), 0)', classes('DemandDeposit'));
const averageAum = assets('avg(a.avg_aum)', `${MONTHS_AGO} BETWEEN 1 AND 3`);
const payroll = `EXISTS ${txns('1', `t.kind = 'payroll' AND ${D} - t.txn_date < 60`)}`;
const affluent = `coalesce(${averageAum} >= 500000, false)`;

type Form = [readback: string, condition: { when?: Group; unless?: Group }, sql: string];
const when = (...items: Item[]) => ({ when: all(...items) });
const unless = (...items: Item[]) => ({ unless: any(...items) });
const tooManyCalls: Condition = { count: { ...phoneWithin(30), op: '>=', value: 2 } };
const capped = unless(tooManyCalls);

const PAYROLL = '代发工资客户（近 60 天内有代发工资入账）';
const AFFLUENT = '财富客户（近 3 个整月的月日均资产平均不低于 500,000 元）';
const NEAR_MATURITY = '临期定存客户（持有 0 至 30 天内到期的定期存款）';
const CONSERVATIVE = '保守客户（风险等级不高于 2 级）';
const ACTIVE = `活跃保守客户（属于${CONSERVATIVE}，且（近 30 天内有信用卡消费，或近 30 天内电话触达不少于 2 次））`;
const conservative = 'coalesce(c.risk_level <= 2, false)';
const active = `(${conservative} AND (EXISTS ${txns('1', `t.kind = 'card_spend' AND ${D} - t.txn_date < 30`)} OR ${calls(30)} >= 2))`;

const FORMS: Form[] = [
  // 客户自己的属性
  ['风险等级不低于 2 级', when(is('riskLevel', '>=', 2)), 'c.risk_level >= 2'],
  ['风险等级为 3 级', when(is('riskLevel', '=', 3)), 'c.risk_level = 3'],
  ['风险等级不为 3 级', when(is('riskLevel', '!=', 3)), 'c.risk_level <> 3'],
  ['风险等级是 1、5 级之一', when(is('riskLevel', 'in', [1, 5])), 'c.risk_level IN (1, 5)'],
  ['风险等级在 2 至 4 级之间', when(is('riskLevel', 'between', [2, 4])), 'c.risk_level BETWEEN 2 AND 4'],
  ['谢绝营销', when(is('marketingOptOut', '=', true)), 'c.marketing_opt_out'],
  ['未谢绝营销', when(is('marketingOptOut', '!=', true)), 'NOT c.marketing_opt_out'],
  ['开户日期不早于 2020-01-01', when(is('openDate', '>=', '2020-01-01')), "c.open_date >= '2020-01-01'"],
  // 按基准日折算的属性
  ['年龄不低于 55 周岁', when(is('age', '>=', 55)), `${AGE} >= 55`],
  ['年龄高于 59 周岁', when(is('age', '>', 59)), `${AGE} > 59`],
  ['年龄低于 30 周岁', when(is('age', '<', 30)), `${AGE} < 30`],
  ['年龄不高于 25 周岁', when(is('age', '<=', 25)), `${AGE} <= 25`],
  ['年龄为 40 周岁', when(is('age', '=', 40)), `${AGE} = 40`],
  ['年龄不为 40 周岁', when(is('age', '!=', 40)), `${AGE} <> 40`],
  ['年龄在 45 至 59 周岁之间', when(is('age', 'between', [45, 59])), `${AGE} BETWEEN 45 AND 59`],
  ['年龄是 30、40、50 周岁之一', when(is('age', 'in', [30, 40, 50])), `${AGE} IN (30, 40, 50)`],
  ['开户天数在 30 至 90 天之间', when(is('daysSinceOpen', 'between', [30, 90])), `${D} - c.open_date BETWEEN 30 AND 90`],
  ['开户天数是 100、200、300 天之一', when(is('daysSinceOpen', 'in', [100, 200, 300])), `${D} - c.open_date IN (100, 200, 300)`],
  // 有没有某种关联记录
  ['持有定期存款', when(exists('holds', product('TimeDeposit'))), `EXISTS ${holdings('1', TIME_DEPOSIT)}`],
  ['未持有理财产品', when(notExists('holds', product('WealthProduct'))), `NOT EXISTS ${holdings('1', classes('WealthProduct'))}`],
  [
    '持有 0 至 30 天内到期且持有金额不低于 100,000 元的整存整取',
    when(exists('holds', product('LumpSumDeposit'), is('daysToMaturity', 'between', [0, 30]), is('amount', '>=', 100_000))),
    `EXISTS ${holdings('1', `${classes('LumpSumDeposit')} AND h.maturity_date - ${D} BETWEEN 0 AND 30 AND h.amount >= 100000`)}`,
  ],
  ['近 180 天内没有交易流水', when(notExists('hasTransaction', is('daysSinceTxn', '<', 180))), `NOT EXISTS ${txns('1', `${D} - t.txn_date < 180`)}`],
  [
    '没有距交易天数在 0 至 60 天之间的转账', when(notExists('hasTransaction', is('kind', '=', 'transfer'), is('daysSinceTxn', 'between', [0, 60]))),
    `NOT EXISTS ${txns('1', `t.kind = 'transfer' AND ${D} - t.txn_date BETWEEN 0 AND 60`)}`,
  ],
  [
    '近 8 天内有电话或短信触达', when(exists('hasContact', is('channel', 'in', ['phone', 'sms']), is('daysSinceContact', '<=', 7))),
    `EXISTS ${contacts('1', `t.channel IN ('phone', 'sms') AND ${D} - t.contact_date <= 7`)}`,
  ],
  [
    '近 10 天内有触达渠道不为电话的触达记录', when(exists('hasContact', is('channel', '!=', 'phone'), is('daysSinceContact', '<', 10))),
    `EXISTS ${contacts('1', `t.channel <> 'phone' AND ${D} - t.contact_date < 10`)}`,
  ],
  [
    '上月的月日均资产不低于 200,000 元', when(exists('hasMonthlyAsset', is('monthsAgo', '=', 1), is('avgAum', '>=', 200_000))),
    `EXISTS ${assets('1', `${MONTHS_AGO} = 1 AND a.avg_aum >= 200000`)}`,
  ],
  [
    '有距今整月数是 1、3 个月之一且月日均资产不低于 800,000 元的月资产记录',
    when(exists('hasMonthlyAsset', is('monthsAgo', 'in', [1, 3]), is('avgAum', '>=', 800_000))),
    `EXISTS ${assets('1', `${MONTHS_AGO} IN (1, 3) AND a.avg_aum >= 800000`)}`,
  ],
  [
    '没有距今整月数不为 1 个月且月日均资产低于 200,000 元的月资产记录',
    when(notExists('hasMonthlyAsset', is('monthsAgo', '!=', 1), is('avgAum', '<', 200_000))),
    `NOT EXISTS ${assets('1', `${MONTHS_AGO} <> 1 AND a.avg_aum < 200000`)}`,
  ],
  // where 里的“或”
  [
    '持有（距到期天数不高于 3 天，或持有金额不低于 400,000 元）的持有记录',
    { when: all({ exists: { link: 'holds', where: any(is('daysToMaturity', '<=', 3), is('amount', '>=', 400_000)) } }) },
    `EXISTS ${holdings('1', `(h.maturity_date - ${D} <= 3 OR h.amount >= 400000)`)}`,
  ],
  [
    '持有（持有金额不低于 400,000 元，或所持产品为基金）的持有记录',
    { when: all({ exists: { link: 'holds', where: any(is('amount', '>=', 400_000), product('Fund')) } }) },
    `EXISTS ${holdings('1', `(h.amount >= 400000 OR ${classes('Fund')})`)}`,
  ],
  // 计数，一条都没有时是 0
  ['近 30 天内电话触达少于 2 次', when({ count: { ...phoneWithin(30), op: '<', value: 2 } }), `${calls(30)} < 2`],
  ['近 90 天内电话触达为 0 次', when({ count: { ...phoneWithin(90), op: '=', value: 0 } }), `${calls(90)} = 0`],
  ['近 30 天内电话触达不为 0 次', when({ count: { ...phoneWithin(30), op: '!=', value: 0 } }), `${calls(30)} <> 0`],
  ['近 30 天内电话触达在 1 至 2 次之间', when({ count: { ...phoneWithin(30), op: 'between', value: [1, 2] } }), `${calls(30)} BETWEEN 1 AND 2`],
  ['近 30 天内电话触达是 0、2 次之一', when({ count: { ...phoneWithin(30), op: 'in', value: [0, 2] } }), `${calls(30)} IN (0, 2)`],
  ['定期存款不少于 2 笔', when({ count: { link: 'holds', where: all(product('TimeDeposit')), op: '>=', value: 2 } }), `${holdings('count(*)', TIME_DEPOSIT)} >= 2`],
  // 合计，一条都没有时是 0；平均、最小、最大，一条都没有时不满足
  ['活期存款的持有金额合计不低于 99,999.99 元', when({ sum: { ...demand, op: '>=', value: 99_999.99 } }), `${demandTotal} >= 99999.99`],
  ['活期存款的持有金额合计低于 1,000 元', when({ sum: { ...demand, op: '<', value: 1000 } }), `${demandTotal} < 1000`],
  [
    '近 30 天内信用卡消费的交易金额合计在 1,000 至 5,000 元之间',
    when({ sum: { link: 'hasTransaction', path: 'txnAmount', where: all(is('kind', '=', 'card_spend'), is('daysSinceTxn', '<', 30)), op: 'between', value: [1000, 5000] } }),
    `${txns('coalesce(sum(t.amount), 0)', `t.kind = 'card_spend' AND ${D} - t.txn_date < 30`)} BETWEEN 1000 AND 5000`,
  ],
  ['近 3 个整月的月日均资产平均不低于 500,000 元', when({ avg: { ...recentAum, op: '>=', value: 500_000 } }), `${averageAum} >= 500000`],
  ['近 3 个整月的月日均资产平均低于 1,000 元', when({ avg: { ...recentAum, op: '<', value: 1000 } }), `${averageAum} < 1000`],
  [
    '定期存款的持有金额最大不低于 800,000 元', when({ max: { link: 'holds', path: 'amount', where: all(product('TimeDeposit')), op: '>=', value: 800_000 } }),
    `${holdings('max(h.amount)', TIME_DEPOSIT)} >= 800000`,
  ],
  [
    '定期存款的持有金额最小不高于 6,000 元', when({ min: { link: 'holds', path: 'amount', where: all(product('TimeDeposit')), op: '<=', value: 6000 } }),
    `${holdings('min(h.amount)', TIME_DEPOSIT)} <= 6000`,
  ],
  [
    '电话触达的距触达天数最小不高于 3 天', when({ min: { link: 'hasContact', path: 'daysSinceContact', where: all(is('channel', '=', 'phone')), op: '<=', value: 3 } }),
    `${contacts(`min(${D} - t.contact_date)`, "t.channel = 'phone'")} <= 3`,
  ],
  [
    '电话触达的距触达天数最大不低于 170 天', when({ max: { link: 'hasContact', path: 'daysSinceContact', where: all(is('channel', '=', 'phone')), op: '>=', value: 170 } }),
    `${contacts(`max(${D} - t.contact_date)`, "t.channel = 'phone'")} >= 170`,
  ],
  [
    '理财产品的距到期天数最小在 0 至 10 天之间', when({ min: { link: 'holds', path: 'daysToMaturity', where: all(product('WealthProduct')), op: 'between', value: [0, 10] } }),
    `${holdings(`min(h.maturity_date - ${D})`, classes('WealthProduct'))} BETWEEN 0 AND 10`,
  ],
  [
    '定期存款的到期日最早不早于 2028-01-01', when({ min: { link: 'holds', path: 'maturityDate', where: all(product('TimeDeposit')), op: '>=', value: '2028-01-01' } }),
    `${holdings('min(h.maturity_date)', TIME_DEPOSIT)} >= '2028-01-01'`,
  ],
  [
    '月日均资产不低于 0 元的距今整月数最大低于 3 个月', when({ max: { link: 'hasMonthlyAsset', path: 'monthsAgo', where: all(is('avgAum', '>=', 0)), op: '<', value: 3 } }),
    `${assets(`max(${MONTHS_AGO})`, 'a.avg_aum >= 0')} < 3`,
  ],
  // 且和或
  ['风险等级不低于 2 级，且持有基金', { when: all(all(is('riskLevel', '>=', 2), exists('holds', product('Fund')))) }, `c.risk_level >= 2 AND EXISTS ${holdings('1', classes('Fund'))}`],
  ['风险等级不低于 5 级，或年龄不低于 80 周岁', { when: any(is('riskLevel', '>=', 5), is('age', '>=', 80)) }, `c.risk_level >= 5 OR ${AGE} >= 80`],
  [
    '持有基金，或持有理财产品', { when: any(exists('holds', product('Fund')), exists('holds', product('WealthProduct'))) },
    `EXISTS ${holdings('1', classes('Fund', 'WealthProduct'))}`,
  ],
  [
    '风险等级不低于 5 级，或近 30 天内电话触达不少于 3 次，或持有基金，或近 3 个整月的月日均资产平均不低于 500,000 元',
    { when: any(is('riskLevel', '>=', 5), { count: { ...phoneWithin(30), op: '>=', value: 3 } }, exists('holds', product('Fund')), { avg: { ...recentAum, op: '>=', value: 500_000 } }) },
    `c.risk_level >= 5 OR ${calls(30)} >= 3 OR EXISTS ${holdings('1', classes('Fund'))} OR ${averageAum} >= 500000`,
  ],
  [
    '（风险等级为 1 级，且年龄低于 30 周岁），或（未持有基金，且活期存款的持有金额合计不低于 200,000 元）',
    { when: any(all(is('riskLevel', '=', 1), is('age', '<', 30)), all(notExists('holds', product('Fund')), { sum: { ...demand, op: '>=', value: 200_000 } })) },
    `(c.risk_level = 1 AND ${AGE} < 30) OR (NOT EXISTS ${holdings('1', classes('Fund'))} AND ${demandTotal} >= 200000)`,
  ],
  // “或”里有几支要查关联记录，另外又有可能没有值的东西，例如频控的计数
  [
    '持有基金，或持有理财产品；近 30 天内电话触达少于 2 次',
    { when: any(exists('holds', product('Fund')), exists('holds', product('WealthProduct'))), ...capped },
    `EXISTS ${holdings('1', classes('Fund', 'WealthProduct'))} AND ${calls(30)} < 2`,
  ],
  [
    '未持有基金，或持有理财产品；近 30 天内电话触达少于 2 次',
    { when: any(notExists('holds', product('Fund')), exists('holds', product('WealthProduct'))), ...capped },
    `(NOT EXISTS ${holdings('1', classes('Fund'))} OR EXISTS ${holdings('1', classes('WealthProduct'))}) AND ${calls(30)} < 2`,
  ],
  [
    `属于${PAYROLL}，或持有基金，或风险等级为 1 级`,
    { when: any({ is_a: 'PayrollCustomer' }, exists('holds', product('Fund')), is('riskLevel', '=', 1)) },
    `${payroll} OR EXISTS ${holdings('1', classes('Fund'))} OR c.risk_level = 1`,
  ],
  [
    '（持有基金，且（年龄低于 40 周岁，或持有理财产品）），或未持有定期存款；近 30 天内电话触达少于 2 次',
    { when: any(all(exists('holds', product('Fund')), any(is('age', '<', 40), exists('holds', product('WealthProduct')))), notExists('holds', product('TimeDeposit'))), ...capped },
    `((EXISTS ${holdings('1', classes('Fund'))} AND (${AGE} < 40 OR EXISTS ${holdings('1', classes('WealthProduct'))})) OR NOT EXISTS ${holdings('1', TIME_DEPOSIT)}) AND ${calls(30)} < 2`,
  ],
  [
    '持有（所持产品为基金，或所持产品为理财产品）的持有记录；近 30 天内电话触达少于 2 次',
    { when: all({ exists: { link: 'holds', where: any(product('Fund'), product('WealthProduct')) } }), ...capped },
    `EXISTS ${holdings('1', classes('Fund', 'WealthProduct'))} AND ${calls(30)} < 2`,
  ],
  // 一条记录同时满足“或”的两支，只能数一遍
  [
    '（持有金额不低于 50,000 元，或所持产品为基金）的持有记录不少于 2 笔',
    when({ count: { link: 'holds', where: any(is('amount', '>=', 50_000), product('Fund')), op: '>=', value: 2 } }),
    `${holdings('count(*)', `(h.amount >= 50000 OR ${classes('Fund')})`)} >= 2`,
  ],
  // 客群，含引用别的客群的客群
  [`属于${PAYROLL}`, when({ is_a: 'PayrollCustomer' }), payroll],
  [`属于${AFFLUENT}，或风险等级不低于 5 级`, { when: any({ is_a: 'AffluentCustomer' }, is('riskLevel', '>=', 5)) }, `${affluent} OR c.risk_level >= 5`],
  [
    `属于${PAYROLL}，或近 30 天内电话触达为 0 次`, { when: any({ is_a: 'PayrollCustomer' }, { count: { ...phoneWithin(30), op: '=', value: 0 } }) },
    `${payroll} OR ${calls(30)} = 0`,
  ],
  [`属于${ACTIVE}`, when({ is_a: 'ActiveConservativeCustomer' }), active],
  // 策略写的是排除条件，回读和 SQL 都是取反之后的准入条件。缺数据的不放行
  ['未谢绝营销', unless(is('marketingOptOut', '=', true)), 'NOT c.marketing_opt_out'],
  ['风险等级不低于 4 级', unless({ path: 'riskLevel', op: '<', value_from: 'campaign.minRiskLevel' }), 'c.risk_level >= 4'],
  ['风险等级低于 1 级或高于 2 级', unless(is('riskLevel', 'between', [1, 2])), 'c.risk_level NOT BETWEEN 1 AND 2'],
  ['风险等级不是 1、2 级之一', unless(is('riskLevel', 'in', [1, 2])), 'c.risk_level NOT IN (1, 2)'],
  [
    '年龄不低于 18 周岁；年龄不高于 60 周岁；近 30 天内电话触达少于 2 次',
    unless(is('age', '<', 18), is('age', '>', 60), { count: { ...phoneWithin(30), op: '>=', value: 2 } }), `${AGE} BETWEEN 18 AND 60 AND ${calls(30)} < 2`,
  ],
  ['风险等级不为 1 级，或年龄低于 60 周岁', { unless: all(is('riskLevel', '=', 1), is('age', '>=', 60)) }, `c.risk_level <> 1 OR ${AGE} < 60`],
  [
    '未持有基金，或持有理财产品', { unless: all(exists('holds', product('Fund')), notExists('holds', product('WealthProduct'))) },
    `NOT EXISTS ${holdings('1', classes('Fund'))} OR EXISTS ${holdings('1', classes('WealthProduct'))}`,
  ],
  [
    '未持有基金，或持有理财产品；近 30 天内电话触达少于 2 次',
    unless(all(exists('holds', product('Fund')), notExists('holds', product('WealthProduct'))), tooManyCalls),
    `(NOT EXISTS ${holdings('1', classes('Fund'))} OR EXISTS ${holdings('1', classes('WealthProduct'))}) AND ${calls(30)} < 2`,
  ],
  ['近 3 个整月的月日均资产平均低于 500,000 元', unless({ avg: { ...recentAum, op: '>=', value: 500_000 } }), `${averageAum} < 500000`],
  // “不属于某客群”是补集：缺数据的客户不属于客群，所以放行
  [`不属于${PAYROLL}`, unless({ is_a: 'PayrollCustomer' }), `NOT ${payroll}`],
  [`不属于${AFFLUENT}`, unless({ is_a: 'AffluentCustomer' }), `NOT ${affluent}`],
  [`不属于${CONSERVATIVE}`, unless({ is_a: 'ConservativeCustomer' }), `NOT ${conservative}`],
  [`不属于${ACTIVE}`, unless({ is_a: 'ActiveConservativeCustomer' }), `NOT ${active}`],
  [`不属于${AFFLUENT}，或风险等级低于 4 级`, { unless: all({ is_a: 'AffluentCustomer' }, is('riskLevel', '>=', 4)) }, `NOT ${affluent} OR c.risk_level < 4`],
  // 最近答复。value_from: campaign 是正在判断的那个活动，对别的活动的答复不算
  ['近 90 天内没有对这个活动的采纳或婉拒', unless(exists('hasAnswer', aboutThis, ...answeredIn(90))), `NOT ${answers(RECENT)}`],
  ['近 90 天内有对这个活动的采纳或婉拒', unless(notExists('hasAnswer', aboutThis, ...answeredIn(90))), answers(RECENT)],
  ['对这个活动的最近答复少于 1 条', unless({ count: { link: 'hasAnswer', where: all(aboutThis), op: '>=', value: 1 } }), `NOT ${answers('true')}`],
  [
    '没有（（对这个活动，且最后的答复为婉拒），或距答复天数低于 85 天）的最近答复',
    unless({ exists: { link: 'hasAnswer', where: any(all(aboutThis, is('answer', '=', 'declined')), is('daysSinceAnswer', '<', 85)) } }),
    `NOT ${answers("a.outcome = 'declined'")} AND NOT ${answers(`${D} - a.feedback_date < 85`, 'true')}`,
  ],
  [
    '未谢绝营销；近 90 天内没有对这个活动的采纳或婉拒；年龄不低于 18 周岁；近 30 天内接通的电话触达少于 2 次',
    unless(is('marketingOptOut', '=', true), exists('hasAnswer', aboutThis, ...answeredIn(90)), is('age', '<', 18), named('connected_calls', { days: 30 }, '>=', 2)),
    `NOT c.marketing_opt_out AND NOT ${answers(RECENT)} AND ${AGE} >= 18 AND ${answeredCalls(30)} < 2`,
  ],
  ['有约时间', when(exists('hasAnswer', is('answer', '=', 'callback'))), answers("a.outcome = 'callback'", 'true')],
  [
    '近 90 天内有答复的活动为理财类活动的采纳或婉拒', when(exists('hasAnswer', { path: 'answerAbout', is_a: 'WealthCampaign' }, ...answeredIn(90))),
    answers(RECENT, "f.campaign = 'PensionWeek'"),
  ],
  // 引用函数，每个函数一条，频控也写成引用
  ['近 30 天内接通的电话触达少于 2 次', unless(named('connected_calls', { days: 30 }, '>=', 2)), `${answeredCalls(30)} < 2`],
  ['近 90 天内电话触达为 0 次', unless(named('phone_contacts', { days: 90 }, '!=', 0)), `${calls(90)} = 0`],
  ...([
    ['近 90 天内信用卡消费为 0 笔', named('card_spend_count', { days: 90 }, '=', 0), `${txns('count(*)', `t.kind = 'card_spend' AND ${D} - t.txn_date < 90`)} = 0`],
    ['近 30 天内信用卡消费的交易金额合计不低于 5,000 元', named('card_spend_total', { days: 30 }, '>=', 5000), `${txns('coalesce(sum(t.amount), 0)', `t.kind = 'card_spend' AND ${D} - t.txn_date < 30`)} >= 5000`],
    ['活期存款的持有金额合计不低于 200,000 元', named('demand_deposit_total', {}, '>=', 200_000), `${demandTotal} >= 200000`],
    ['信用卡白金卡为 0 笔', named('platinum_card_count', {}, '=', 0), `${holdings('count(*)', PLATINUM)} = 0`],
    ['近 2 个整月的月日均资产平均不低于 500,000 元', named('average_assets', { months: 2 }, '>=', 500_000), `${assets('avg(a.avg_aum)', `${MONTHS_AGO} BETWEEN 1 AND 2`)} >= 500000`],
  ] as const).map(([readback, call, sql]): Form => [
    `${readback}；近 30 天内电话触达少于 2 次`, { ...when(call), ...unless(named('phone_contacts', { days: 30 }, '>=', 2)) }, `${sql} AND ${calls(30)} < 2`,
  ]),
];

// 不属于某客群、指定了活动的答复，写在活动口径里。随机组合按上面那张表的长短来挑，加在那里会把原来的 40 份全换掉，所以另放一张
const notIn = (name: string): Condition => ({ is_not_a: name });
const aboutNamed = (campaign: string) => is('answerAbout', '=', campaign);
const answeredTo = (campaign: string, where: string) => answers(where, `f.campaign = '${campaign}'`);
const accepted = is('answer', '=', 'accepted');
const ACCEPTED = "a.outcome = 'accepted'";
const maturing = `EXISTS ${holdings('1', MATURING)}`;
const LATER: Form[] = [
  [`不属于${PAYROLL}`, when(notIn('PayrollCustomer')), `NOT ${payroll}`],
  [`年龄不低于 55 周岁；不属于${NEAR_MATURITY}`, when(is('age', '>=', 55), notIn('NearMaturityTimeDepositCustomer')), `${AGE} >= 55 AND NOT ${maturing}`],
  ['有对养老理财体验周的采纳', when(exists('hasAnswer', aboutNamed('PensionWeek'), accepted)), answeredTo('PensionWeek', ACCEPTED)],
  [
    '有（（对养老理财体验周，且最后的答复为婉拒），或距答复天数低于 85 天）的最近答复',
    when({ exists: { link: 'hasAnswer', where: any(all(aboutNamed('PensionWeek'), is('answer', '=', 'declined')), is('daysSinceAnswer', '<', 85)) } }),
    `${answeredTo('PensionWeek', "a.outcome = 'declined'")} OR ${answers(`${D} - a.feedback_date < 85`, 'true')}`,
  ],
  ['对养老理财体验周的最近答复不少于 1 条', when({ count: { link: 'hasAnswer', where: all(aboutNamed('PensionWeek')), op: '>=', value: 1 } }), answeredTo('PensionWeek', 'true')],
];
/** 这几条另外配上频控。 */
const LATER_CAPPED: Form[] = [
  [`不属于${AFFLUENT}`, when(notIn('AffluentCustomer')), `NOT ${affluent}`],
  [`不属于${AFFLUENT}，或风险等级不低于 4 级`, { when: any(notIn('AffluentCustomer'), is('riskLevel', '>=', 4)) }, `NOT ${affluent} OR c.risk_level >= 4`],
  [`属于${PAYROLL}；不属于${AFFLUENT}`, when({ is_a: 'PayrollCustomer' }, notIn('AffluentCustomer')), `${payroll} AND NOT ${affluent}`],
  [
    `（不属于${PAYROLL}，且持有基金），或（不属于${AFFLUENT}，且年龄低于 30 周岁）`,
    { when: any(all(notIn('PayrollCustomer'), exists('holds', product('Fund'))), all(notIn('AffluentCustomer'), is('age', '<', 30))) },
    `(NOT ${payroll} AND EXISTS ${holdings('1', classes('Fund'))}) OR (NOT ${affluent} AND ${AGE} < 30)`,
  ],
  ['没有对养老理财体验周的采纳', when(notExists('hasAnswer', aboutNamed('PensionWeek'), accepted)), `NOT ${answeredTo('PensionWeek', ACCEPTED)}`],
  [
    '近 90 天内有对大额存单专享的采纳或婉拒，或风险等级不低于 5 级',
    { when: any(exists('hasAnswer', aboutNamed('LargeCertificate'), ...answeredIn(90)), is('riskLevel', '>=', 5)) }, `${answeredTo('LargeCertificate', RECENT)} OR c.risk_level >= 5`,
  ],
  [
    `有对养老理财体验周的采纳；没有对大额存单专享的采纳；不属于${AFFLUENT}`,
    when(exists('hasAnswer', aboutNamed('PensionWeek'), accepted), notExists('hasAnswer', aboutNamed('LargeCertificate'), accepted), notIn('AffluentCustomer')),
    `${answeredTo('PensionWeek', ACCEPTED)} AND NOT ${answeredTo('LargeCertificate', ACCEPTED)} AND NOT ${affluent}`,
  ],
];
const LATER_FORMS: Form[] = [
  ...LATER,
  ...LATER_CAPPED.map(([readback, form, sql]): Form => [`${readback}；近 30 天内电话触达少于 2 次`, { ...form, ...capped }, `(${sql}) AND ${calls(30)} < 2`]),
  // 策略也能写，取反以后是属于这个客群、没有这样答复过
  [`属于${AFFLUENT}`, unless(notIn('AffluentCustomer')), affluent],
  ['没有对养老理财体验周的婉拒', unless(exists('hasAnswer', aboutNamed('PensionWeek'), is('answer', '=', 'declined'))), `NOT ${answeredTo('PensionWeek', "a.outcome = 'declined'")}`],
];

/**
 * 一种一种对都对，拼在一起仍然可能圈错人（实施计划第 17 节第 18 条）。
 * 所以再从上面随机挑几种，拼成且、或，配上频控。种子固定，每次是同一批。
 */
type Piece = { group: Group; sql: string };
const piecesOf = (forms: Form[]): Piece[] => forms.flatMap(([, { when: group, unless: excluded }, sql]) => (group && !excluded ? [{ group, sql: `coalesce(${sql}, false)` }] : []));
function picking(pieces: Piece[], seed: number): () => Piece {
  let state = seed;
  return () => pieces[(state = (state * 48_271) % 2_147_483_647) % pieces.length]!;
}
const mix = (i: number, [a, b, c, d]: [Piece, Piece, Piece, Piece]): Form => (i % 2 === 0
  ? [`甲或（乙且丙），第 ${i} 份`, { when: any(a.group, all(b.group, c.group)), ...capped }, `(${a.sql} OR (${b.sql} AND ${c.sql})) AND ${calls(30)} < 2`]
  : [`（甲或乙）且（丙或丁），第 ${i} 份`, { when: all(any(a.group, b.group), any(c.group, d.group)), ...capped }, `(${a.sql} OR ${b.sql}) AND (${c.sql} OR ${d.sql}) AND ${calls(30)} < 2`]);
const PIECES = piecesOf(FORMS);
const LATER_PIECES = piecesOf([...LATER, ...LATER_CAPPED]);
const piece = picking(PIECES, 1);
// 后 12 份至少有一样是后加的写法，轮着放在四个位置上
const [later, either] = [picking(LATER_PIECES, 2), picking([...PIECES, ...LATER_PIECES], 3)];
const MIXED = [
  ...Array.from({ length: 40 }, (_, i) => mix(i, [piece(), piece(), piece(), piece()])),
  ...Array.from({ length: 12 }, (_, i) => mix(40 + i, [0, 1, 2, 3].map((at) => (at === Math.floor(i / 2) % (i % 2 === 0 ? 3 : 4) ? later() : either())) as [Piece, Piece, Piece, Piece])),
];
/** 后加的排在最后，原来那些的编号不变。 */
const ALL = [...FORMS, ...MIXED, ...LATER_FORMS];

// ---------- 每条写法当成一个活动，一起编译、一起装进自己的 Ontop ----------

/** 只在这里用的两个客群，其中一个引用另一个。 */
const EXTRA_SEGMENTS: [name: string, label: string, when: Group][] = [
  ['ConservativeCustomer', '保守客户', all(is('riskLevel', '<=', 2))],
  ['ActiveConservativeCustomer', '活跃保守客户', all(
    { is_a: 'ConservativeCustomer' },
    any(exists('hasTransaction', is('kind', '=', 'card_spend'), is('daysSinceTxn', '<', 30)), { count: { ...phoneWithin(30), op: '>=', value: 2 } }),
  )],
];

function compileForms(semantics: Semantics) {
  const files = readTree('rules/segments', 'functions');
  const classTerms = new Map(semantics.vocabulary.classes);
  for (const [name, label, group] of EXTRA_SEGMENTS) {
    const definedIn = `rules/segments/${name}.yaml`;
    classTerms.set(name, { ...classTerms.get('PayrollCustomer')!, name, label, definedIn });
    files[definedIn] = stringify({ segment: name, version: 1, subject: 'Customer', when: group });
  }
  const campaigns = ALL.map(([label, form], i): Campaign => {
    const policy: Policy = { name: `Policy${i}`, label, appliesTo: 'Campaign', definedIn: `rules/policies/form${i}.yaml` };
    // 只试策略的，活动口径写一条人人都满足的
    const group = form.when ?? all(is('daysSinceOpen', '>=', 0));
    const quoted = (items: Condition[]) => items.map((c) => ({ ...c, quote: '-' }));
    if (form.unless) files[policy.definedIn] = stringify({ policy: policy.name, applies_to: 'Campaign', layer: 'contact', version: 1, subject: 'Customer', unless: form.unless });
    files[`rules/campaigns/form${i}.yaml`] = stringify({
      rule: `R-${i}`, campaign: `Form${i}`, version: 1, effective: { from: AS_OF, to: AS_OF }, subject: 'Customer',
      when: 'all' in group ? { all: quoted(group.all) } : { any: quoted(group.any) }, source: { doc: '-', section: '-' },
    });
    return {
      ...semantics.campaigns[0]!, name: `Form${i}`, label, minRiskLevel: 4, validFrom: AS_OF, validTo: AS_OF,
      definedIn: `rules/campaigns/form${i}.yaml`, policies: form.unless ? [policy] : [],
    };
  });
  return compileRules(parseRules(files), {
    ...semantics, campaigns, policies: campaigns.flatMap((c) => c.policies), vocabulary: { ...semantics.vocabulary, classes: classTerms },
  }, undefined, semantics.campaigns);
}

const { ontop } = stackOn('-forms', { fuseki: 0, ontop: 38081, checker: 0, trial: 0 }, '');
const directory = join(BUILD_DIR, 'forms');
let db: Client;
let drop: () => Promise<void>;
let run: ActiveRun;

beforeAll(async () => {
  const semantics = await loadSemantics();
  const { campaigns, files } = generate(compileForms(semantics), semantics.vocabulary.enumValues, AS_OF);
  mkdirSync(directory, { recursive: true });
  for (const [name, content] of Object.entries(files)) writeFileSync(join(directory, name), content);
  ({ db, drop } = await temporaryDatabase('forms_test', { customers: 10_000, seed: 7, asOf: AS_OF }));
  // 造数只给几位黄金客户写了反馈，也只有他们有没接通的电话。这里给每个用到答复的活动另外补上，天数落在 90 天前后，有的没有记日期
  const asked = [...FORMS.flatMap(([, , sql], i) => (sql.includes(THIS) ? [`Form${i}`] : [])), 'PensionWeek', 'LargeCertificate'];
  await db.query(`INSERT INTO feedback (customer_id, session_id, campaign, rule_id, rule_version, outcome, feedback_date)
    SELECT c.customer_id, gen_random_uuid(), k.name, 'R-0', 1, (ARRAY['accepted', 'declined', 'callback', 'not_mentioned'])[(c.customer_id / 3 + k.nth * time + time) % 4 + 1],
           CASE WHEN (c.customer_id + time) % 11 > 0 THEN ${D} - (75 + (c.customer_id * 7 + k.nth + time * 5) % 30)::int END
    FROM customer c CROSS JOIN unnest($1::text[]) WITH ORDINALITY AS k (name, nth) CROSS JOIN generate_series(1, 3) AS time
    WHERE (c.customer_id + k.nth) % 5 = 0 AND time <= c.customer_id % 4
    ORDER BY c.customer_id, k.nth, time`, [asked]);
  await db.query("UPDATE contact SET connected = false WHERE channel = 'phone' AND contact_id % 3 = 0");
  await db.query('ANALYZE feedback, contact');
  await stopJava(ontop);
  await startOntop(ontop, ONTOLOGY_DIR, directory, db.database);
  run = { releaseId: 0, asOf: AS_OF, directory, endpoint: ontop.endpoint, campaigns, actions: [] };
});
afterAll(async () => {
  await stopJava(ontop);
  await drop();
  rmSync(directory, { recursive: true });
});

/** 有两条查询单独跑就要 27 秒，和别的测试一起跑会过 60 秒。 */
const SLOW = 180_000;

/** 均匀取 n 个左右。 */
const sample = (ids: string[], n: number) => ids.filter((_, i) => i % Math.ceil(ids.length / n) === 0);

/** 名单的查询拿这几位客户经理的来比。黄金客户都归 1001。 */
const MANAGERS = ['1001', '1002', '1003'];

/** 规则、独立查询、名单的查询、证据查询，四条路都和手写 SQL 比。比的是能联系的：策略都写成那一层，活动自己的口径也在里面。返回满足和不满足的各有多少人。 */
async function reconcile(name: string, sql: string): Promise<[inside: number, outside: number]> {
  const { rows } = await db.query<{ customer_id: string; manager_id: string; expected: boolean }>(
    `SELECT customer_id, manager_id::text, coalesce(${sql.replaceAll(THIS, name)}, false) AS expected FROM customer c ORDER BY customer_id`,
  );
  const [inside, outside] = [true, false].map((e) => rows.filter((r) => r.expected === e).map((r) => r.customer_id)) as [string[], string[]];
  expectSameCustomers(await customersFrom(run.endpoint, `SELECT DISTINCT ?c WHERE { ?c :contactableFor :${name} }`), inside, '规则');
  expectSameCustomers(await customersFrom(run.endpoint, readFileSync(join(directory, `${name}.match.rq`), 'utf8')), inside, '独立查询');
  const own = readFileSync(join(directory, `${name}.list.rq`), 'utf8');
  for (const manager of MANAGERS) {
    expectSameCustomers(await customersFrom(run.endpoint, own.replaceAll(MANAGER_ID, manager)), rows.filter((r) => r.expected && r.manager_id === manager).map((r) => r.customer_id), `${manager} 的名单`);
  }
  const sampled = [...sample(inside, 10), ...sample(outside, 10)];
  const contactable = await inParallel(sampled, async (id) => (await evidence(run, id, name)).contactable);
  expectSameCustomers(sampled.filter((_, i) => contactable[i]), sample(inside, 10), '证据查询');
  return [inside.length, outside.length];
}

const formsFrom = (start: number, forms: Form[]) => forms.map(([readback, form, sql], i) => ({ readback, form, sql, name: `Form${start + i}` }));
test.each([...formsFrom(0, FORMS), ...formsFrom(FORMS.length + MIXED.length, LATER_FORMS)])(
  '$readback', async ({ readback, form, sql, name }) => {
    const manifest = run.campaigns.find((c) => c.campaign === name)!;
    expect(manifest.conditions.filter((c) => form.when || c.layer === 'contact').map((c) => c.text).join('；')).toBe(readback);
    // 人人满足或者没人满足的用例，什么也对不出来
    for (const customers of await reconcile(name, sql)) expect(customers).toBeGreaterThan(0);
  }, SLOW,
);

test.each(formsFrom(FORMS.length, MIXED))('随机组合：$readback', async ({ sql, name }) => {
  await reconcile(name, sql);
}, SLOW);
