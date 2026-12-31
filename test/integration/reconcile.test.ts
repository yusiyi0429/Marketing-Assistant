// 对账：同一个问题，经 Ontop 查到的和手写 SQL 查到的必须相同。
// SQL 不从绑定生成。那样绑定写错了列，两边会一起错。
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { DATA_NS, ONTOP_SPARQL } from '../../src/config.ts';
import { addDays, addYears, firstOfMonth } from '../../src/dates.ts';
import type { Needs } from '../../src/api.ts';
import { connect, openPool } from '../../src/db/client.ts';
import { onRelease } from '../../src/engine/evaluate.ts';
import { devStack } from '../../src/engine/processes.ts';
import { find, type Product } from '../../src/inquiry/fit.ts';
import { buyerOf, NOTHING } from '../../src/inquiry/products.ts';
import { shelf } from '../../src/inquiry/shelf.ts';
import { contextOf } from '../../src/outreach/standing.ts';
import { loadBindings } from '../../src/semantic/bindings.ts';
import { loadVocabulary } from '../../src/semantic/vocabulary.ts';
import { select } from '../../src/sparql.ts';
import { goldenCustomers } from '../../src/synth/golden.ts';
import { judgeProducts, offeredWith, type Asked } from '../oracle.ts';
import { expectSameCustomers, inParallel, NAMED_ONLY } from './helpers.ts';

let db: Client;
let asOf: string;

beforeAll(async () => {
  db = await connect();
  asOf = (await db.query<{ as_of: string }>('SELECT as_of FROM app.dataset_info')).rows[0]!.as_of;
});
afterAll(() => db.end());

/** 没有值的写成 undefined，和 Ontop 那边一样：反馈表里可能还一条都没有。 */
const sqlRow = async (sql: string) => (await db.query<(string | number | null)[]>({ text: sql, rowMode: 'array' })).rows[0]!.map((v) => (v === null ? undefined : String(v)));
const ontopRow = async (query: string, names: string[]) => {
  const row = (await select(ONTOP_SPARQL, query))[0]!;
  return names.map((n) => row[n]);
};
const customerId = (iri: string) => iri.replace(`${DATA_NS}customer/`, '');

const product = (...classes: string[]) => `product_class IN (${classes.map((c) => `'${c}'`).join(', ')})`;
const PRODUCT_CLASSES: Record<string, string> = {
  Product: 'true',
  DemandDeposit: product('DemandDeposit'),
  TimeDeposit: product('TimeDeposit', 'LumpSumDeposit', 'InstallmentDeposit'),
  LumpSumDeposit: product('LumpSumDeposit'),
  InstallmentDeposit: product('InstallmentDeposit'),
  WealthProduct: product('WealthProduct'),
  Fund: product('Fund'),
  CreditCard: product('CreditCard'),
  ...Object.fromEntries(NAMED_ONLY.products.map((name) => [name, product(name)])),
};

const CLASSES: Record<string, string> = {
  Customer: 'SELECT count(*) FROM customer',
  Manager: 'SELECT count(*) FROM manager',
  Holding: 'SELECT count(*) FROM holding',
  Contact: 'SELECT count(*) FROM contact',
  Transaction: 'SELECT count(*) FROM txn',
  MonthlyAsset: 'SELECT count(*) FROM asset_monthly',
  Feedback: 'SELECT count(*) FROM feedback',
  Answer: 'SELECT count(*) FROM last_answer',
  Appointment: 'SELECT count(*) FROM appointment',
  Inquiry: 'SELECT count(*) FROM inquiry',
  ...Object.fromEntries(Object.entries(PRODUCT_CLASSES).map(([c, where]) => [c, `SELECT count(*) FROM product WHERE ${where}`])),
};

// 日期、数字、文本属性：条数、最小值、最大值。只比条数的话，绑错了列也看不出来
const DATA_PROPERTIES: Record<string, string> = {
  birthDate: 'SELECT count(birth_date), min(birth_date), max(birth_date) FROM customer',
  openDate: 'SELECT count(open_date), min(open_date), max(open_date) FROM customer',
  riskLevel: 'SELECT count(risk_level), min(risk_level), max(risk_level) FROM customer',
  assessmentDate: 'SELECT count(assessment_date), min(assessment_date), max(assessment_date) FROM customer',
  managerName: 'SELECT count(manager_name), min(manager_name), max(manager_name) FROM manager',
  productName: 'SELECT count(product_name), min(product_name), max(product_name) FROM product',
  productRiskLevel: 'SELECT count(risk_level), min(risk_level), max(risk_level) FROM product',
  termDays: 'SELECT count(term_days), min(term_days), max(term_days) FROM product',
  minAmount: 'SELECT count(min_amount), min(min_amount), max(min_amount) FROM product',
  amount: 'SELECT count(amount), min(amount), max(amount) FROM holding',
  maturityDate: 'SELECT count(maturity_date), min(maturity_date), max(maturity_date) FROM holding',
  channel: 'SELECT count(channel), min(channel), max(channel) FROM contact',
  contactDate: 'SELECT count(contact_date), min(contact_date), max(contact_date) FROM contact',
  txnDate: 'SELECT count(txn_date), min(txn_date), max(txn_date) FROM txn',
  txnAmount: 'SELECT count(amount), min(amount), max(amount) FROM txn',
  kind: 'SELECT count(kind), min(kind), max(kind) FROM txn',
  month: 'SELECT count(month), min(month), max(month) FROM asset_monthly',
  avgAum: 'SELECT count(avg_aum), min(avg_aum), max(avg_aum) FROM asset_monthly',
  outcome: 'SELECT count(outcome), min(outcome), max(outcome) FROM feedback',
  note: 'SELECT count(note), min(note), max(note) FROM feedback',
  feedbackDate: 'SELECT count(feedback_date), min(feedback_date), max(feedback_date) FROM feedback',
  inCall: 'SELECT count(session_id), min(session_id::text), max(session_id::text) FROM feedback',
  ruleId: 'SELECT count(rule_id), min(rule_id), max(rule_id) FROM feedback',
  ruleVersion: 'SELECT count(rule_version), min(rule_version), max(rule_version) FROM feedback',
  declineReason: 'SELECT count(decline_reason), min(decline_reason), max(decline_reason) FROM feedback',
  answer: 'SELECT count(outcome), min(outcome), max(outcome) FROM last_answer',
  answerDate: 'SELECT count(feedback_date), min(feedback_date), max(feedback_date) FROM last_answer',
  appointmentDate: 'SELECT count(appointment_date), min(appointment_date), max(appointment_date) FROM appointment',
  appointmentTime: 'SELECT count(appointment_time), min(appointment_time), max(appointment_time) FROM appointment',
  appointmentReason: 'SELECT count(reason), min(reason), max(reason) FROM appointment',
  appointmentKind: 'SELECT count(kind), min(kind), max(kind) FROM appointment',
  bookedIn: 'SELECT count(session_id), min(session_id::text), max(session_id::text) FROM appointment',
  inquiryAmount: 'SELECT count(amount), min(amount), max(amount) FROM inquiry',
  neededInDays: 'SELECT count(needed_in), min(needed_in), max(needed_in) FROM inquiry',
  fluctuation: 'SELECT count(fluctuation), min(fluctuation), max(fluctuation) FROM inquiry',
  inquiryAnswer: 'SELECT count(answer), min(answer), max(answer) FROM inquiry',
  inquiredIn: 'SELECT count(session_id), min(session_id::text), max(session_id::text) FROM inquiry',
};
const BOOLEAN_PROPERTIES: Record<string, string> = {
  marketingOptOut: 'SELECT count(*) FILTER (WHERE marketing_opt_out), count(*) FILTER (WHERE NOT marketing_opt_out) FROM customer',
  onSale: 'SELECT count(*) FILTER (WHERE on_sale), count(*) FILTER (WHERE NOT on_sale) FROM product',
  connected: 'SELECT count(*) FILTER (WHERE connected), count(*) FILTER (WHERE NOT connected) FROM contact',
};
// 对象属性：条数，以及指向多少个不同的对象
const OBJECT_PROPERTIES: Record<string, string> = {
  managedBy: 'SELECT count(*), count(DISTINCT manager_id) FROM customer',
  heldBy: 'SELECT count(*), count(DISTINCT customer_id) FROM holding',
  ofProduct: 'SELECT count(*), count(DISTINCT product_id) FROM holding',
  contactOf: 'SELECT count(*), count(DISTINCT customer_id) FROM contact',
  transactionOf: 'SELECT count(*), count(DISTINCT customer_id) FROM txn',
  assetOf: 'SELECT count(*), count(DISTINCT customer_id) FROM asset_monthly',
  feedbackOf: 'SELECT count(customer_id), count(DISTINCT customer_id) FROM feedback',
  aboutCampaign: 'SELECT count(*), count(DISTINCT campaign) FROM feedback',
  answerOf: 'SELECT count(*), count(DISTINCT customer_id) FROM last_answer',
  answerAbout: 'SELECT count(*), count(DISTINCT campaign) FROM last_answer',
  appointmentOf: 'SELECT count(*), count(DISTINCT customer_id) FROM appointment',
  appointmentAbout: 'SELECT count(campaign), count(DISTINCT campaign) FROM appointment',
  inquiryOf: 'SELECT count(*), count(DISTINCT customer_id) FROM inquiry',
  inquiryAbout: 'SELECT count(product_id), count(DISTINCT product_id) FROM inquiry',
};

describe('有绑定的类和属性', () => {
  test('下面的清单没有遗漏：和 mapping.ttl 里绑定的完全一样', async () => {
    const [bindings, vocabulary] = await Promise.all([loadBindings(), loadVocabulary()]);
    const classes = bindings.flatMap((b) => (b.classColumn === null ? [b.class] : vocabulary.classes.get(b.class)!.descendants));
    const properties = bindings.flatMap((b) => [...b.columns.keys(), ...b.links.keys()]);
    expect(Object.keys(CLASSES).sort()).toEqual(classes.sort());
    expect(Object.keys({ ...DATA_PROPERTIES, ...BOOLEAN_PROPERTIES, ...OBJECT_PROPERTIES }).sort()).toEqual(properties.sort());
  });

  test.each(Object.entries(CLASSES))('类 %s', async (name, sql) => {
    expect(await ontopRow(`SELECT (COUNT(*) AS ?n) WHERE { ?x a :${name} }`, ['n'])).toEqual(await sqlRow(sql));
  });

  test.each(Object.entries(DATA_PROPERTIES))('属性 %s', async (name, sql) => {
    const actual = await ontopRow(`SELECT (COUNT(?v) AS ?n) (MIN(?v) AS ?lo) (MAX(?v) AS ?hi) WHERE { ?x :${name} ?v }`, ['n', 'lo', 'hi']);
    // 小数的写法两边可能不同（1000 和 1000.00），按数值比
    const normalize = (v: string | undefined) => (v !== undefined && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v);
    expect(actual.map(normalize)).toEqual((await sqlRow(sql)).map(normalize));
  });

  test.each(Object.entries(BOOLEAN_PROPERTIES))('属性 %s', async (name, sql) => {
    const count = async (value: boolean) => (await ontopRow(`SELECT (COUNT(*) AS ?n) WHERE { ?x :${name} ${value} }`, ['n']))[0];
    expect([await count(true), await count(false)]).toEqual(await sqlRow(sql));
  });

  test.each(Object.entries(OBJECT_PROPERTIES))('属性 %s', async (name, sql) => {
    expect(await ontopRow(`SELECT (COUNT(*) AS ?n) (COUNT(DISTINCT ?o) AS ?d) WHERE { ?x :${name} ?o }`, ['n', 'd'])).toEqual(await sqlRow(sql));
  });

  test.each(Object.entries(PRODUCT_CLASSES))('持有记录经产品归到 %s', async (name, where) => {
    expect(await ontopRow(`SELECT (COUNT(*) AS ?n) WHERE { ?h :ofProduct ?p . ?p a :${name} }`, ['n']))
      .toEqual(await sqlRow(`SELECT count(*) FROM holding JOIN product USING (product_id) WHERE ${where}`));
  });
});

// 两边都查库，不拿造数时写死的值比：坐席提交的动作会改这些客户的数据。造得对不对在 synth.test.ts 里核对
describe('黄金客户的事实逐条相同', () => {
  const ids = () => goldenCustomers(asOf).map((c) => c.id);
  const iris = () => ids().map((id) => `<${DATA_NS}customer/${id}>`).join(' ');
  /** 把一行拼成一段文字再排序，两边都按这个格式比。数字按数值写，空值写成 -。 */
  const line = (...values: (string | number | boolean | null | undefined)[]) =>
    values.map((v) => (v === null || v === undefined ? '-' : /^\d+\.\d+$/.test(String(v)) ? String(Number(v)) : String(v))).join(' ');
  /** sql 的第一列是客户号，后面的列和 names 对应。 */
  const compare = async (body: string, names: string[], sql: string) => {
    const rows = await select(ONTOP_SPARQL, `SELECT ?c ${names.map((n) => `?${n}`).join(' ')} WHERE { VALUES ?c { ${iris()} } ${body} }`);
    const { rows: expected } = await db.query<(string | number | boolean | null)[]>({ text: `${sql} WHERE customer_id = ANY($1)`, values: [ids()], rowMode: 'array' });
    expect(expected.length).toBeGreaterThan(0);
    expect(rows.map((r) => line(customerId(r.c!), ...names.map((n) => r[n]))).sort()).toEqual(expected.map((r) => line(...r)).sort());
  };

  test('客户', () => compare(
    '?c :birthDate ?birth ; :openDate ?open ; :marketingOptOut ?out . OPTIONAL { ?c :riskLevel ?risk }',
    ['birth', 'open', 'risk', 'out'],
    'SELECT customer_id, birth_date, open_date, risk_level, marketing_opt_out FROM customer',
  ));
  test('持有', () => compare(
    '?h :heldBy ?c ; :amount ?amount . OPTIONAL { ?h :maturityDate ?maturity }',
    ['amount', 'maturity'],
    'SELECT customer_id, amount, maturity_date FROM holding',
  ));
  test('触达', () => compare(
    '?t :contactOf ?c ; :channel ?channel ; :contactDate ?date .',
    ['channel', 'date'],
    'SELECT customer_id, channel, contact_date FROM contact',
  ));
  test('交易', () => compare(
    '?t :transactionOf ?c ; :kind ?kind ; :txnDate ?date ; :txnAmount ?amount .',
    ['kind', 'date', 'amount'],
    'SELECT customer_id, kind, txn_date, amount FROM txn',
  ));
  test('月资产', () => compare(
    '?a :assetOf ?c ; :month ?month ; :avgAum ?aum .',
    ['month', 'aum'],
    'SELECT customer_id, month, avg_aum FROM asset_monthly',
  ));
});

// 落地方案的实验没有覆盖交易流水、月资产和月份窗口，在这里补上。写法照实施计划第 8.2 节
describe('时间窗和聚合圈出的客户相同', () => {
  const day = (offset: number) => `"${addDays(asOf, offset)}"^^xsd:date`;
  const month = (offset: number) => `"${firstOfMonth(asOf, offset)}"^^xsd:date`;
  const cases: [name: string, where: () => string, sql: () => string][] = [
    [
      '近 60 天有代发工资入账（exists，交易）',
      () => `?c a :Customer . FILTER EXISTS { ?t :transactionOf ?c ; :kind "payroll" ; :txnDate ?d . FILTER(?d > ${day(-60)}) }`,
      () => `SELECT DISTINCT customer_id FROM txn WHERE kind = 'payroll' AND DATE '${asOf}' - txn_date < 60`,
    ],
    [
      '近 180 天没有任何交易（not exists，交易）',
      () => `?c a :Customer . FILTER NOT EXISTS { ?t :transactionOf ?c ; :txnDate ?d . FILTER(?d > ${day(-180)}) }`,
      () => `SELECT customer_id FROM customer EXCEPT SELECT customer_id FROM txn WHERE DATE '${asOf}' - txn_date < 180`,
    ],
    [
      '近 30 天信用卡消费合计不低于 5,000 元（sum，交易）',
      () => `{ SELECT ?c (SUM(?a) AS ?s) WHERE { ?t :transactionOf ?c ; :kind "card_spend" ; :txnDate ?d ; :txnAmount ?a . FILTER(?d > ${day(-30)}) } GROUP BY ?c } FILTER(?s >= 5000)`,
      () => `SELECT customer_id FROM txn WHERE kind = 'card_spend' AND DATE '${asOf}' - txn_date < 30 GROUP BY 1 HAVING sum(amount) >= 5000`,
    ],
    [
      '近 30 天信用卡消费不少于 5 笔（count，交易）',
      () => `?c a :Customer . OPTIONAL { SELECT ?c (COUNT(?t) AS ?n) WHERE { ?t :transactionOf ?c ; :kind "card_spend" ; :txnDate ?d . FILTER(?d > ${day(-30)}) } GROUP BY ?c } FILTER(COALESCE(?n, 0) >= 5)`,
      () => `SELECT customer_id FROM txn WHERE kind = 'card_spend' AND DATE '${asOf}' - txn_date < 30 GROUP BY 1 HAVING count(*) >= 5`,
    ],
    [
      '持有信用卡、近 90 天消费为 0 笔（count 为零，交易）',
      () => `?c a :Customer . FILTER EXISTS { ?h :heldBy ?c ; :ofProduct ?p . ?p a :CreditCard }
        OPTIONAL { SELECT ?c (COUNT(?t) AS ?n) WHERE { ?t :transactionOf ?c ; :kind "card_spend" ; :txnDate ?d . FILTER(?d > ${day(-90)}) } GROUP BY ?c } FILTER(COALESCE(?n, 0) = 0)`,
      () => `SELECT customer_id FROM holding JOIN product USING (product_id) WHERE product_class = 'CreditCard'
        EXCEPT SELECT customer_id FROM txn WHERE kind = 'card_spend' AND DATE '${asOf}' - txn_date < 90`,
    ],
    [
      '近 3 个整月的月日均资产平均不低于 50 万（avg，月份窗口）',
      () => `{ SELECT ?c (AVG(?v) AS ?s) WHERE { ?a :assetOf ?c ; :month ?m ; :avgAum ?v . FILTER(?m >= ${month(-3)} && ?m <= ${month(-1)}) } GROUP BY ?c } FILTER(?s >= 500000)`,
      () => `SELECT customer_id FROM asset_monthly WHERE month >= date_trunc('month', DATE '${asOf}') - INTERVAL '3 months' AND month < date_trunc('month', DATE '${asOf}')
        GROUP BY 1 HAVING avg(avg_aum) >= 500000`,
    ],
    [
      '上月月日均资产不低于 20 万（exists，单月）',
      () => `?c a :Customer . FILTER EXISTS { ?a :assetOf ?c ; :month ?m ; :avgAum ?v . FILTER(?m = ${month(-1)} && ?v >= 200000) }`,
      () => `SELECT customer_id FROM asset_monthly WHERE month = date_trunc('month', DATE '${asOf}') - INTERVAL '1 month' AND avg_aum >= 200000`,
    ],
    [
      '30 天内有定期存款到期（exists，类层次）',
      () => `?c a :Customer . FILTER EXISTS { ?h :heldBy ?c ; :ofProduct ?p ; :maturityDate ?m . ?p a :TimeDeposit . FILTER(?m >= ${day(0)} && ?m <= ${day(30)}) }`,
      () => `SELECT DISTINCT customer_id FROM holding JOIN product USING (product_id)
        WHERE ${PRODUCT_CLASSES.TimeDeposit} AND maturity_date - DATE '${asOf}' BETWEEN 0 AND 30`,
    ],
    // 两层嵌套，四种组合
    [
      '持有信用卡（exists 套 exists）',
      () => `?c a :Customer . FILTER EXISTS { ?h :heldBy ?c . FILTER EXISTS { ?h :ofProduct ?p . ?p a :CreditCard } }`,
      () => `SELECT DISTINCT customer_id FROM holding JOIN product USING (product_id) WHERE ${PRODUCT_CLASSES.CreditCard}`,
    ],
    [
      '30 天内有定期以外的持有到期（exists 套 not exists）',
      () => `?c a :Customer . FILTER EXISTS { ?h :heldBy ?c ; :maturityDate ?m . FILTER(?m >= ${day(0)} && ?m <= ${day(30)}) FILTER NOT EXISTS { ?h :ofProduct ?p . ?p a :TimeDeposit } }`,
      () => `SELECT DISTINCT customer_id FROM holding JOIN product USING (product_id)
        WHERE NOT ${PRODUCT_CLASSES.TimeDeposit} AND maturity_date - DATE '${asOf}' BETWEEN 0 AND 30`,
    ],
    [
      '没有信用卡（not exists 套 exists）',
      () => `?c a :Customer . FILTER NOT EXISTS { ?h :heldBy ?c . FILTER EXISTS { ?h :ofProduct ?p . ?p a :CreditCard } }`,
      () => `SELECT customer_id FROM customer EXCEPT SELECT customer_id FROM holding JOIN product USING (product_id) WHERE ${PRODUCT_CLASSES.CreditCard}`,
    ],
    [
      '除了活期没有别的持有（not exists 套 not exists）',
      () => `?c a :Customer . FILTER NOT EXISTS { ?h :heldBy ?c . FILTER NOT EXISTS { ?h :ofProduct ?p . ?p a :DemandDeposit } }`,
      () => `SELECT customer_id FROM customer EXCEPT SELECT customer_id FROM holding JOIN product USING (product_id) WHERE NOT ${PRODUCT_CLASSES.DemandDeposit}`,
    ],
  ];

  test.each(cases)('%s', async (_name, where, sql) => {
    const actual = (await select(ONTOP_SPARQL, `SELECT DISTINCT ?c WHERE { ${where()} }`)).map((r) => customerId(r.c!));
    const expected = (await db.query<{ customer_id: string }>(sql())).rows.map((r) => r.customer_id);
    expect(expected.length).toBeGreaterThan(0);
    expectSameCustomers(actual, expected);
  });
});

// 能买哪几款，没过的是哪几条。只读，两边都现查
describe('客户来问', () => {
  /** 黄金客户，和随机抽的 600 位。2 月 29 日出生的另外抽 20 位：没有这一天的年份，生日算哪天最容易错。 */
  const customers = async () => (await db.query<{ id: string }>(
    `SELECT customer_id AS id FROM customer WHERE customer_id >= 900000001
     UNION (SELECT customer_id FROM customer ORDER BY hashint8extended(customer_id, 4) LIMIT 600)
     UNION (SELECT customer_id FROM customer WHERE to_char(birth_date, 'MM-DD') = '02-29' ORDER BY customer_id LIMIT 20) ORDER BY 1`)).rows.map((r) => r.id);
  /** 几组不同的需要：都不填，常见的几种，和正好碰在边上的。 */
  const NEEDS: Partial<Needs>[] = [
    {},
    { amount: 130_000, available_in: '26d', needed_in: '6m', fluctuation: 'small' },
    { amount: 200_000, needed_in: '365d', fluctuation: 'none' }, // 起购正好 20 万，期限正好 365 天
    { amount: 9_999.99, needed_in: '1y', fluctuation: 'large' },
    { amount: 999.99, available_in: '2m', needed_in: '2m' },
    { available_in: '1y', needed_in: '5y', fluctuation: 'large' },
  ];
  const line = (n: number, product: string, bars: string[], endsOn: string | null) => `${n} ${product} ${bars.join(',')} ${endsOn}`;
  /** 程序算的，写成和手写 SQL 一样的行。能卖的才给到期日。 */
  async function judged(asked: Asked[], shelves: Map<string, Product[]>) {
    const ids = [...new Set(asked.map((a) => a.customer_id))];
    const buyers = new Map((await inParallel(ids, async (id) => [id, await buyerOf(db, id)] as const, 1)));
    return asked.flatMap(({ customer_id: id, as_of, ...needs }, n) => {
      const { products, unfit } = find(shelves.get(id)!, buyers.get(id)!, needs, as_of);
      return [...products.map((p) => line(n, p.name, [], p.ends_on)), ...unfit.map((p) => line(n, p.name, p.reasons.map((r) => r.bar), null))];
    }).sort();
  }
  const expected = async (asked: Asked[]) => (await judgeProducts(db, asked)).map((r) => line(r.n, r.product, r.bars, r.bars.length === 0 ? r.ends_on : null)).sort();
  const differs = (a: string[], b: string[]) => { const known = new Set(b); return a.filter((x) => !known.has(x)).slice(0, 5); };

  test('每位客户、每组需要、每款产品：能不能买，没过的是哪几条，哪天到期，挂着哪几个活动，都和手写 SQL 相同', async ({ task }) => {
    const pool = openPool();
    try {
      const within = onRelease(pool, devStack);
      const ids = await customers();
      expect(ids.length).toBeGreaterThan(600);
      const shelves = new Map(await inParallel(ids, (id) => within(async (context) =>
        [id, await shelf(context, id, await contextOf(context, { id: '', customerId: id, operatorId: null, kind: 'inquiry', campaign: null }))] as const), 4));
      const asked = ids.flatMap((id) => NEEDS.map((needs): Asked => ({ ...NOTHING, ...needs, customer_id: id, as_of: asOf })));
      const [actual, wanted] = [await judged(asked, shelves), await expected(asked)];
      expect(wanted).toHaveLength(asked.length * 26);
      expect([differs(actual, wanted), differs(wanted, actual), actual.length]).toEqual([[], [], wanted.length]);

      const hung = [...shelves].flatMap(([id, products]) => products.flatMap((p) => p.campaigns.map((c) => `${id} ${p.name} ${c.campaign}`))).sort();
      const offered = await offeredWith(db, asOf, ids);
      expect(offered.length).toBeGreaterThan(100);
      expect([differs(hung, offered), differs(offered, hung), hung.length]).toEqual([[], [], offered.length]);
      task.meta.customers = ids.length;
    } finally {
      await pool.end();
    }
  });

  test('满 18、满 65 周岁和测评满一年，差一天、正好、多一天，都和手写 SQL 相同', async () => {
    const ids = await customers();
    const { rows } = await db.query<{ id: string; born: string; assessed: string | null }>('SELECT customer_id AS id, birth_date AS born, assessment_date AS assessed FROM customer WHERE customer_id = ANY ($1)', [ids]);
    const around = (date: string) => [-1, 0, 1].map((days) => addDays(date, days));
    const asked = rows.flatMap(({ id, born, assessed }) => [...around(addYears(born, 18)), ...around(addYears(born, 65)), ...(assessed === null ? [] : around(addYears(assessed, 1)))]
      .map((date): Asked => ({ ...NOTHING, customer_id: id, as_of: date })));
    const products = (await db.query<Product>(
      `SELECT product_id AS id, product_name AS name, risk_level, term_days, min_amount::float8 AS min_amount, on_sale, product_class IN ('WealthProduct', 'Fund') AS invests FROM product WHERE product_class <> 'CreditCard'`))
      .rows.map((p) => ({ ...p, disclosure: 'invests' in p && p.invests ? '有风险' : null, class: '', campaigns: [], not_alongside: null }));
    const [actual, wanted] = [await judged(asked, new Map(ids.map((id) => [id, products]))), await expected(asked)];
    expect([differs(actual, wanted), differs(wanted, actual), actual.length]).toEqual([[], [], wanted.length]);
  });
});
