// 本体平台的只读接口：条数、分布、试算都和手写 SQL 相同；抽候选也在这个库上跑一遍。SQL 照说明的意思写，不看生成的查询。用自己的一套进程和临时库。
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Client, Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Contactable, Ontology, Spread, Sweep, Todo, Trial } from '../../src/api.ts';
import { BUILD_DIR } from '../../src/config.ts';
import { openPool } from '../../src/db/client.ts';
import { stackOn, stopJava } from '../../src/engine/processes.ts';
import { activate, activeRun, createRelease, semanticsOf } from '../../src/engine/release.ts';
import { extract, writeExtraction, type Extraction } from '../../src/extract/extract.ts';
import { gateOf } from '../../src/platform/gate.ts';
import { sweepOf } from '../../src/platform/sweep.ts';
import { compileRules } from '../../src/rules/compile.ts';
import { parseRules } from '../../src/rules/load.ts';
import type { Node } from '../../src/rules/tree.ts';
import { createApp } from '../../src/server/app.ts';
import { openSession } from '../../src/session.ts';
import { toolbox } from '../../src/tools/tools.ts';
import { readTree } from '../fixtures.ts';
import { contactableSql, ORACLE, SEGMENTS } from '../oracle.ts';
import { inParallel, temporaryDatabase, NAMED_ONLY } from './helpers.ts';

const AS_OF = '2026-12-28';
const D = `DATE '${AS_OF}'`;
const stack = stackOn('-platform-test', { fuseki: 33049, ontop: 38094, checker: 33050, trial: 38116 }, join(BUILD_DIR, 'platform-test-releases'));
let db: Client;
let drop: () => Promise<void>;
let pool: Pool;
let releaseId: number;
let app: ReturnType<typeof createApp>;

/** 每张表的内容各算一个校验和。 */
async function contentsOf(client: Client): Promise<Record<string, string>> {
  const { rows } = await client.query<{ name: string }>("SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables WHERE schemaname IN ('public', 'app') ORDER BY 1");
  const sums: Record<string, string> = {};
  for (const { name } of rows) sums[name] = (await client.query<{ sum: string }>(`SELECT count(*) || ' ' || coalesce(sum(hashtextextended(t::text, 0)), 0) AS sum FROM ${name} t`)).rows[0]!.sum;
  return sums;
}
let before: Record<string, string>;

/** 现有的七个函数里没有的写法：换算过的属性取最小，where 里的“或”，“且”里面再套一层，直接拿日期算、拿日期比。 */
const EXTRA = {
  'functions/last_contact.yaml': `function: last_contact
label: 最近一次触达是几天前
description: 从来没有触达过的客户没有这个数
on: Customer
compute:
  min: {link: hasContact, path: daysSinceContact, where: {all: [{path: channel, op: in, value: [phone, sms]}]}}
`,
  'functions/due_or_large.yaml': `function: due_or_large
label: {days} 天内到期的，或者 10 万元以上的，有几笔
description: 两样占一样就数
on: Customer
params:
  days: {type: integer, label: 天数, min: 0, max: 720}
compute:
  count:
    link: holds
    where:
      any:
        - {path: daysToMaturity, op: between, value: [0, $days]}
        - {path: amount, op: ">=", value: 100000}
`.replace('label: {days}', 'label: "{days}').replace('有几笔', '有几笔"'),
  'functions/recent_calls.yaml': `function: recent_calls
label: 近 10 天电话触达次数
description: 条件多套了一层
on: Customer
compute:
  count: {link: hasContact, where: {all: [{path: channel, op: "=", value: phone}, {all: [{path: daysSinceContact, op: "<", value: 10}]}]}}
`,
  'functions/latest_maturity.yaml': `function: latest_maturity
label: 2027 年以后最晚的到期日
description: 没有这样的持有就没有这个数
on: Customer
compute:
  max: {link: holds, path: maturityDate, where: {all: [{path: maturityDate, op: ">=", value: "2027-01-01"}]}}
`,
};

/** 现有的客群没有写“不属于”，也没有指定过活动。 */
const UNASKED = 'rules/segments/unasked.yaml';
const UNASKED_CLASS = `
:UnaskedCustomer a owl:Class ; rdfs:subClassOf :Customer ; rdfs:label "还没有答复体验周的客户"@zh ;
    :definedIn "${UNASKED}" .
`;
const UNASKED_RULE = `segment: UnaskedCustomer
version: 1
subject: Customer
when:
  all:
    - {is_not_a: PayrollCustomer}
    - not_exists: {link: hasAnswer, where: {all: [{path: answerAbout, op: "=", value: PensionWeek}, {path: answer, op: in, value: [accepted, declined]}]}}
`;

beforeAll(async () => {
  ({ db, drop } = await temporaryDatabase('platform_test', { customers: 3_000, seed: 11, asOf: AS_OF }));
  const files: Record<string, string> = { ...readTree('ontology', 'rules', 'functions', 'actions'), ...EXTRA, [UNASKED]: UNASKED_RULE };
  files['ontology/bank.ttl'] += UNASKED_CLASS;
  releaseId = (await createRelease(db, { createdBy: '经办人', reviewedBy: '复核人' }, stack, files)).id;
  await activate(db, releaseId, AS_OF, stack);
  before = await contentsOf(db);
  pool = openPool('platform_test');
  app = createApp(pool, {} as Parameters<typeof createApp>[1], {} as Parameters<typeof createApp>[2], stack); // 这几个接口用不到工具和助手
});
afterAll(async () => {
  await Promise.all([stack.fuseki, stack.ontop, stack.checker, stack.trial].map(stopJava));
  await pool.end();
  await drop();
  rmSync(stack.releases, { recursive: true, force: true });
});

async function request<T>(path: string, body?: unknown): Promise<{ status: number; body: T }> {
  const res = await app.request(`/api/ontology${path}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
  return { status: res.status, body: await res.json() as T };
}
const tryOn = (path: string, customerId: string, params?: object) => request<Trial>(`/${path}/trial`, { customer_id: customerId, ...(params && { params }) });

test('管本体的人是另一份名单；抽取页和发布页的接口挂在同一个服务上，说得出哪里不对', async () => {
  expect(await request('/operators')).toEqual({ status: 200, body: [{ id: '1001', name: '林晓' }, { id: '1002', name: '周宁' }, { id: '1003', name: '陈默' }] });
  for (const [path, status, error] of [['/api/releases/99', 404, '没有这个发布'], ['/api/extraction/none', 404, '没有这个接口']] as const) {
    const res = await app.request(path);
    expect([res.status, await res.json()]).toEqual([status, { error }]);
  }
});

// ---------- 照函数的说明手写，都是 customer c 上的一个值 ----------

const holdings = (select: string, where: string) => `(SELECT ${select} FROM holding h JOIN product p USING (product_id) WHERE h.customer_id = c.customer_id AND ${where})`;
const contacts = (select: string, where: string) => `(SELECT ${select} FROM contact t WHERE t.customer_id = c.customer_id AND ${where})`;
const spent = (select: string, days: number) => `(SELECT ${select} FROM txn t WHERE t.customer_id = c.customer_id AND t.kind = 'card_spend' AND ${D} - t.txn_date < ${days})`;
const assets = (months: number) =>
  `(SELECT avg(avg_aum) FROM asset_monthly a WHERE a.customer_id = c.customer_id AND a.month >= date_trunc('month', ${D}) - INTERVAL '${months} months' AND a.month < date_trunc('month', ${D}))`;
const phone = (days: number) => contacts('count(*)', `t.channel = 'phone' AND ${D} - t.contact_date < ${days}`);
const connected = (days: number) => contacts('count(*)', `t.channel = 'phone' AND t.connected AND ${D} - t.contact_date < ${days}`);
const demand = holdings('coalesce(sum(h.amount), 0)', "p.product_class = 'DemandDeposit'");
const lastContact = contacts(`min(${D} - t.contact_date)`, "t.channel IN ('phone', 'sms')");
const latestMaturity = holdings(`max(h.maturity_date) - ${D}`, "h.maturity_date >= DATE '2027-01-01'");
const inPayroll = `EXISTS (SELECT FROM txn t WHERE t.customer_id = c.customer_id AND t.kind = 'payroll' AND ${D} - t.txn_date < 60)`;
const inUnasked = `(NOT ${inPayroll} AND coalesce((SELECT f.outcome FROM feedback f WHERE f.customer_id = c.customer_id AND f.campaign = 'PensionWeek' AND f.outcome <> 'not_mentioned' ORDER BY f.feedback_id DESC LIMIT 1), '') NOT IN ('accepted', 'declined'))`;
const dueOrLarge = (days: number) => holdings('count(*)', `(h.maturity_date BETWEEN ${D} AND ${D} + ${days} OR h.amount >= 100000)`);

/** 同时试几位。一位要并着查两三次，再多，和别的集成测试加起来，数据库的 100 个连接就不够了。 */
const AT_ONCE = 2;

/** 几个一组，和页面上的写法一样。 */
const byCount = (unit: string) => `CASE WHEN v < 5 THEN v || ' ${unit}' WHEN v < 10 THEN '5 至 9 ${unit}' WHEN v < 20 THEN '10 至 19 ${unit}' WHEN v < 50 THEN '20 至 49 ${unit}' ELSE '更多' END`;
const MONEY = `CASE WHEN v = 0 THEN '0 元' WHEN v < 1000 THEN '不到 1,000 元' WHEN v < 5000 THEN '1,000 至 5,000 元' WHEN v < 10000 THEN '5,000 至 1 万元'
  WHEN v < 50000 THEN '1 万至 5 万元' WHEN v < 100000 THEN '5 万至 10 万元' WHEN v < 500000 THEN '10 万至 50 万元' WHEN v < 1000000 THEN '50 万至 100 万元' WHEN v < 5000000 THEN '100 万至 500 万元' ELSE '更多' END`;
/** 活期合计有两个门槛，20 万那个不在固定的台阶上，另外切一刀。 */
const DEMAND_MONEY = MONEY.replace("WHEN v < 500000 THEN '10 万至 50 万元'", "WHEN v < 200000 THEN '10 万至 20 万元' WHEN v < 500000 THEN '20 万至 50 万元'");
const EVEN = (width: number, unit: string) => `(floor(v / ${width}) * ${width})::int || ' 至 ' || (floor(v / ${width}) * ${width} + ${width - 1})::int || ' ${unit}'`;

const FUNCTIONS: [path: string, value: string, label: string, isMoney?: boolean][] = [
  ['phone_contacts?days=30', phone(30), byCount('次')],
  ['phone_contacts?days=90', phone(90), byCount('次')],
  ['connected_calls?days=30', connected(30), byCount('次')],
  ['card_spend_count?days=30', spent('count(*)', 30), byCount('笔')],
  ['card_spend_count?days=365', spent('count(*)', 365), byCount('笔')],
  ['card_spend_total?days=30', spent('coalesce(sum(t.amount), 0)', 30), MONEY, true],
  ['demand_deposit_total', demand, DEMAND_MONEY, true],
  ['platinum_card_count', holdings('count(*)', "p.product_name = '信用卡白金卡'"), byCount('笔')],
  ['average_assets?months=3', assets(3), MONEY, true],
  ['average_assets?months=1', assets(1), MONEY, true],
  ['last_contact', lastContact, EVEN(20, '天')],
  ['due_or_large?days=365', dueOrLarge(365), byCount('笔')],
  ['recent_calls', phone(10), byCount('次')],
  ['latest_maturity', latestMaturity, EVEN(100, '天')],
];
const spreadPath = (path: string) => `/functions/${path.replace(/^\w+/, (name) => `${name}/spread`)}`;

test('全部定义一次取齐，条数和业务表相同', async () => {
  const { status, body } = await request<Ontology>('');
  expect([status, body.release, body.as_of]).toEqual([200, releaseId, AS_OF]);
  const counted = async (sql: string) => Number((await db.query<{ n: string }>(`SELECT count(*) AS n FROM ${sql}`)).rows[0]!.n);
  const held = (...classes: string[]) => counted(`holding JOIN product USING (product_id) WHERE product_class IN (${classes.map((c) => `'${c}'`).join()})`);
  const segments: Record<string, number> = { UnaskedCustomer: await counted(`customer c WHERE ${inUnasked}`) };
  for (const [name, sql] of Object.entries(SEGMENTS)) segments[name] = await headcount(sql);
  const expected = {
    Customer: await counted('customer'), Holding: await counted('holding'), Contact: await counted('contact'), Transaction: await counted('txn'),
    MonthlyAsset: await counted('asset_monthly'), Feedback: await counted('feedback'), Appointment: await counted('appointment'), Inquiry: await counted('inquiry'), Product: await counted('product'), Manager: await counted('manager'),
    Answer: await counted("(SELECT DISTINCT customer_id, campaign FROM feedback WHERE outcome <> 'not_mentioned') answered"),
    DemandDeposit: await held('DemandDeposit'), TimeDeposit: await held('TimeDeposit', 'LumpSumDeposit', 'InstallmentDeposit'), LumpSumDeposit: await held('LumpSumDeposit'),
    InstallmentDeposit: await held('InstallmentDeposit'), WealthProduct: await held('WealthProduct'), Fund: await held('Fund'), CreditCard: await held('CreditCard'),
    Campaign: 20, WealthCampaign: 7, PensionCampaign: 2, FundCampaign: 2, DepositCampaign: 5, CardCampaign: 5, ServiceCampaign: 3, Policy: 6,
    ...segments, ...Object.fromEntries([...NAMED_ONLY.products, ...NAMED_ONLY.others].map((name) => [name, 0])),
  };
  expect(Object.fromEntries(body.classes.map((c) => [c.name, c.count]))).toEqual(expected);
  for (const [name, count] of Object.entries(segments)) expect(count, name).toBeGreaterThan(0);
  expect(body.functions.map((f) => f.name).sort()).toEqual(['average_assets', 'card_spend_count', 'card_spend_total', 'connected_calls', 'demand_deposit_total', 'due_or_large', 'last_contact', 'latest_maturity', 'phone_contacts', 'platinum_card_count', 'recent_calls']);
});

/** 照 test/oracle.ts 的写法数人，客户表叫 c，$1 是基准日。 */
const headcount = async (sql: string) => Number((await db.query<{ n: string }>(`SELECT count(*) AS n FROM customer c WHERE $1::date IS NOT NULL AND ${sql}`, [AS_OF])).rows[0]!.n);

test('接没接数据、看漏了几笔、能联系几位，和业务表相同', async () => {
  const { body } = await request<Ontology>('');
  expect(body.classes.filter((c) => !c.connected).map((c) => c.name).sort()).toEqual([...NAMED_ONLY.products, ...NAMED_ONLY.others].sort());
  const held = async (name: string) => Number((await db.query<{ n: string }>("SELECT count(*) AS n FROM holding JOIN product USING (product_id) WHERE product_name LIKE $1 || '%'", [name])).rows[0]!.n);
  const names = {
    GoldCreditCard: '信用卡金卡', CoBrandedCreditCard: '信用卡联名卡', StandardCreditCard: '信用卡普卡', PlatinumCreditCard: '信用卡白金卡', MoneyMarketFund: '货币基金', PensionWealthProduct: '养老理财',
    BondFund: '债券基金', NegotiableCertificateOfDeposit: '大额存单', PensionTargetFund: '养老目标基金', FixedIncomePlusProduct: '固收增强', HybridFund: '混合基金',
  };
  const missed = Object.fromEntries(body.classes.filter((c) => c.missed !== null).map((c) => [c.name, c.missed]));
  expect(Object.keys(missed).sort()).toEqual(Object.keys(names).sort());
  for (const [cls, name] of Object.entries(names)) expect(missed[cls], cls).toBe(await held(name));
  expect(missed.GoldCreditCard).toBeGreaterThan(0);

  // 人数另外取，取过以后跟着定义一起来
  expect(new Set(body.campaigns.map((c) => c.contactable))).toEqual(new Set([null]));
  const { body: reached } = await request<Contactable>('/contactable');
  expect(reached).toEqual({ release: releaseId, as_of: AS_OF, counts: Object.fromEntries(await Promise.all(body.campaigns.map(async ({ name }) => [name, await headcount(contactableSql(name))]))) });
  const { body: again } = await request<Ontology>('');
  expect(Object.fromEntries(again.campaigns.map((c) => [c.name, c.contactable]))).toEqual(reached.counts);
  // 没接数据的类不在图上
  const shown = new Set([...body.tables.flatMap((t) => t.classes), ...body.flow.map((f) => f.from)]);
  for (const name of [...NAMED_ONLY.products, ...NAMED_ONLY.others]) expect(shown).not.toContain(name);
  expect(body.tables.find((t) => t.name === 'product')!.classes).toEqual(['Product', 'DemandDeposit', 'TimeDeposit', 'LumpSumDeposit', 'InstallmentDeposit', 'WealthProduct', 'Fund', 'CreditCard']);
  // 自己有表，没有一条口径用到
  expect(body.tables.find((t) => t.name === 'inquiry')!.classes).toEqual(['Inquiry']);
});

test('没有候选、没有别的发布时，页头上的数都是 0', async () => {
  expect(await request<Todo>('/todo')).toEqual({ status: 200, body: { extraction: 0, releases: 0 } });
});

describe('门槛扫描', () => {
  const atGate = (sql: string, gate: number) => sql.replaceAll('>= 500000', `>= ${gate}`);

  test('每个门槛圈到几位、各活动能联系几位，和手写 SQL 相同；现在的门槛和引擎里的相同', async () => {
    const { status, body } = await request<Sweep>('/segments/AffluentCustomer/sweep');
    expect([status, body.segment, body.label, body.value, body.scale, body.unit, body.step]).toEqual([200, 'AffluentCustomer', '财富客户', 500_000, 10_000, '万元', 50_000]);
    expect(body.campaigns).toEqual([{ name: 'AffluentWealthInvite', label: '财富客户专属理财' }, { name: 'PlatinumUpgrade', label: '白金卡升级' }]);
    expect(body.quotes.map((q) => [q.campaign, q.text])).toEqual([['AffluentWealthInvite', '平均达到 50 万元及以上'], ['PlatinumUpgrade', '平均不低于 50 万元']]);
    expect([body.points.length, body.points[0]!.value, body.points.at(-1)!.value]).toEqual([101, 200_000, 1_200_000]);
    for (const gate of [200_000, 310_000, 500_000, 600_000, 850_000, 1_200_000]) {
      const point = body.points.find((p) => p.value === gate)!;
      expect(point, String(gate)).toEqual({
        value: gate, count: await headcount(`${assets(3)} >= ${gate}`),
        contactable: [await headcount(atGate(contactableSql('AffluentWealthInvite'), gate)), await headcount(atGate(contactableSql('PlatinumUpgrade'), gate))],
      });
    }
    const { body: now } = await request<Ontology>('');
    const current = body.points.find((p) => p.value === body.value)!;
    expect(current.count).toBe(now.classes.find((c) => c.name === 'AffluentCustomer')!.count);
    const { body: { counts } } = await request<Contactable>('/contactable');
    expect(current.contactable).toEqual(body.campaigns.map(({ name }) => counts[name]));
    expect(current.contactable.every((n) => n > 0)).toBe(true);
  });

  test('还有别的条件的客群，别的条件照留：不持卡的刷得再多也不算。还没有活动用它，只有客群自己的人数', async () => {
    const { status, body } = await request<Sweep>('/segments/HighFrequencySpender/sweep');
    expect([status, body.label, body.value, body.unit, body.step, body.campaigns, body.quotes]).toEqual([200, '高频消费客户', 5, '笔', 1, [], []]);
    expect(body.points.map((p) => p.value)).toEqual(Array.from({ length: 24 }, (_, i) => i + 1));
    for (const gate of [1, 5, 8]) {
      const count = await headcount(SEGMENTS.HighFrequencySpender!.replace('>= 5', `>= ${gate}`));
      expect(body.points.find((p) => p.value === gate), String(gate)).toEqual({ value: gate, count, contactable: [] });
    }
  });

  test('反过来用、写在“或”里的活动，也和手写 SQL 相同；不在生效期的一直是 0', async () => {
    const run = await activeRun(db, stack);
    const files = readTree('ontology', 'rules', 'functions', 'actions');
    const semantics = await semanticsOf(stack, files);
    const compiled = compileRules(parseRules(files), semantics);
    const [affluent, payroll] = ['AffluentCustomer', 'PayrollCustomer'].map((name) => compiled.segments.find((s) => s.segment.name === name)!);
    const member = ({ segment, definition }: typeof affluent & {}, negated: boolean): Node => ({ kind: 'member', negated, segment, definition });
    const dormant = compiled.campaigns.find((c) => c.campaign.name === 'DormantWakeup')!;
    const eligibility: Node = { kind: 'all', items: [{ kind: 'any', items: [member(affluent!, true), member(payroll!, false)] }] };
    const swept = (on: typeof run) => sweepOf(on, { ...compiled, campaigns: [{ ...dormant, eligibility, rule: { ...dormant.rule, when: { all: [{ path: 'age', op: '>', value: 0 }] } } }] }, affluent!, gateOf(affluent!.definition, semantics.vocabulary.enumValues)!);
    const { points } = await swept(run);
    const { suitability, contact } = ORACLE.DormantWakeup!;
    for (const gate of [200_000, 500_000, 1_000_000]) {
      const expected = await headcount(`(NOT coalesce(${assets(3)} >= ${gate}, false) OR ${inPayroll}) AND (${suitability}) AND (${contact})`);
      expect(points.find((p) => p.value === gate)!.contactable, String(gate)).toEqual([expected]);
    }
    const ended = await swept({ ...run, campaigns: run.campaigns.map((c) => ({ ...c, inEffect: false })) });
    expect(new Set(ended.points.flatMap((p) => p.contactable))).toEqual(new Set([0]));
  });

  test('没有门槛的客群、不是客群的，404', async () => {
    for (const name of ['PayrollCustomer', 'Customer', 'nothing']) expect((await request(`/segments/${name}/sweep`)).status, name).toBe(404);
  });
});

describe('函数的分布', () => {
  test.each(FUNCTIONS)('%s：每一组的人数和手写 SQL 相同', async (path, value, label) => {
    const { status, body } = await request<Spread>(spreadPath(path));
    expect(status).toBe(200);
    const { rows } = await db.query<{ label: string | null; n: string; low: string }>(
      `SELECT CASE WHEN v IS NOT NULL THEN ${label} END AS label, count(*) AS n, min(v) AS low FROM (SELECT ${value} AS v FROM customer c) x GROUP BY 1 ORDER BY low`,
    );
    const valued = rows.filter((r) => r.label !== null);
    expect(body.bins.filter((b) => b.count > 0)).toEqual(valued.map((r) => ({ label: r.label, count: Number(r.n) })));
    expect(body.missing).toBe(Number(rows.find((r) => r.label === null)?.n ?? 0));
    expect(body.total).toBe(rows.reduce((sum, r) => sum + Number(r.n), 0));
  });

  test('口径里的门槛画得出来，挡住的、圈到的人数和手写 SQL 相同', async () => {
    const reached = async (value: string, test: string) => Number((await db.query<{ n: string }>(`SELECT count(*) AS n FROM customer c WHERE ${value} ${test}`)).rows[0]!.n);
    const cutsOf = async (path: string) => (await request<Spread>(spreadPath(path))).body.cuts;
    expect(await cutsOf('connected_calls?days=30')).toEqual([
      { before: 2, side: 'below', text: '理财类活动、信用卡类活动不推', count: await reached(connected(30), '>= 2') },
      { before: 3, side: 'below', text: '存款类活动不推', count: await reached(connected(30), '>= 3') },
    ]);
    expect(await cutsOf('phone_contacts?days=90')).toEqual([{ before: 1, side: 'above', text: '财富体检', count: await reached(phone(90), '= 0') }]);
    expect(await cutsOf('phone_contacts?days=31')).toEqual([]); // 参数不一样，那几个门槛说的不是这张图
    expect((await cutsOf('demand_deposit_total')).map((c) => [c.text, c.count])).toEqual([['活期闲钱理财', await reached(demand, '>= 100000')], ['大额存单专享', await reached(demand, '>= 200000')]]);
    expect((await cutsOf('average_assets?months=3')).map((c) => [c.text, c.count])).toEqual([['财富客户', await reached(assets(3), '>= 500000')]]);
    // 活动和客群写了同样的门槛，画一条线，两个都写
    expect(await cutsOf('card_spend_count?days=30')).toEqual([{ before: 5, side: 'below', text: '高频消费客户、高频消费返现', count: await reached(spent('count(*)', 30), '>= 5') }]);
  });

  test('怎么算的，一步一步说得清', async () => {
    const stepsOf = async (path: string) => (await request<Spread>(spreadPath(path))).body.steps;
    expect(await stepsOf('phone_contacts?days=30')).toEqual(['触达记录', '触达渠道为电话', '近 30 天内', '有几次']);
    expect(await stepsOf('connected_calls?days=30')).toEqual(['触达记录', '触达渠道为电话', '接通', '近 30 天内', '有几次']);
    expect(await stepsOf('average_assets?months=3')).toEqual(['月资产记录', '近 3 个整月', '月日均资产平均']);
    expect(await stepsOf('latest_maturity')).toEqual(['持有记录', '到期日不早于 2027-01-01', '到期日最大', '离基准日还有几天']);
  });

  test('时间窗比库里的记录还长时，说明最早的一条在什么时候', async () => {
    const oldestOf = async (path: string) => (await request<Spread>(spreadPath(path))).body.oldest;
    const { rows: [first] } = await db.query<{ days: number }>(`SELECT ${D} - min(contact_date) AS days FROM contact`);
    expect([await oldestOf(`phone_contacts?days=${first!.days}`), await oldestOf(`phone_contacts?days=${first!.days + 2}`)]).toEqual([null, `库里最早的触达记录在 ${first!.days} 天前`]);
    expect([await oldestOf('average_assets?months=3'), await oldestOf('demand_deposit_total')]).toEqual([null, null]);
  });
});

test.each<[string, string, string, string]>([
  ['age', 'customer', `date_part('year', age(${D}, birth_date))`, "(floor(v / 10) * 10)::int || ' 至 ' || (floor(v / 10) * 10 + 9)::int || ' 周岁'"],
  ['daysToMaturity', 'holding', `maturity_date - ${D}`, "CASE WHEN v < 0 THEN '已过 ' || -(floor(v / 100.0) * 100 + 99)::int || ' 至 ' || -(floor(v / 100.0) * 100)::int || ' 天' ELSE (v / 100 * 100) || ' 至 ' || (v / 100 * 100 + 99) || ' 天' END"],
  ['monthsAgo', 'asset_monthly', `(date_part('year', ${D}) - date_part('year', month)) * 12 + date_part('month', ${D}) - date_part('month', month)`, "v || ' 个月'"],
  ['yearsSinceAssessment', 'customer', `date_part('year', age(${D}, assessment_date))`, "v || ' 年'"],
  ['daysSinceAnswer', 'last_answer', `${D} - feedback_date`, EVEN(10, '天')],
])('换算 %s 的分布，和手写 SQL 相同', async (name, table, value, label) => {
  const { body } = await request<Spread>(`/derived/${name}/spread`);
  const { rows } = await db.query<{ label: string | null; n: string; low: string }>(
    `SELECT CASE WHEN v IS NOT NULL THEN ${label} END AS label, count(*) AS n, min(v) AS low FROM (SELECT ${value} AS v FROM ${table}) x GROUP BY 1 ORDER BY low`,
  );
  expect(body.bins.filter((b) => b.count > 0)).toEqual(rows.filter((r) => r.label !== null).map((r) => ({ label: r.label!.replace('已过 -', '已过 '), count: Number(r.n) })));
  expect(body.missing).toBe(Number(rows.find((r) => r.label === null)?.n ?? 0));
});

describe('试一位客户', () => {
  test('函数算出来的数，和手写 SQL 相同；打勾的记录加起来就是它', async () => {
    const { rows } = await db.query<Record<string, string | null>>(`SELECT c.customer_id AS id, ${FUNCTIONS.map(([, value], i) => `${value} AS f${i}`).join(', ')}
      FROM customer c WHERE customer_id >= 900000000 OR customer_id % 20 = 0`);
    expect(rows.length).toBeGreaterThan(150);
    await inParallel(rows, async (row) => {
      for (const [i, [path, , , isMoney]] of FUNCTIONS.entries()) {
        const [, name, query] = /^(\w+)\??(.*)$/.exec(path)!;
        const { body } = await tryOn(`functions/${name}`, row.id!, Object.fromEntries([...new URLSearchParams(query)].map(([k, v]) => [k, Number(v)])));
        if (body.kind !== 'value') throw new Error('应当是一个值');
        const expected = row[`f${i}`];
        const shown = body.value === null ? null : Number(body.value.replace(/[^\d.]/g, ''));
        if (expected == null) expect(shown, `${row.id} ${path}`).toBeNull();
        else expect(shown, `${row.id} ${path}`).toBeCloseTo(Number(expected), 1);

        const amounts = body.records.filter((r) => r.counted).map((r) => Number(r.cells.at(-1)!.text.replace(/[^\d.]/g, '')));
        const total = amounts.reduce((sum, n) => sum + n, 0);
        const fromRecords = !isMoney ? amounts.length : name === 'average_assets' ? total / amounts.length : total;
        if (name === 'last_contact' || name === 'latest_maturity') expect(amounts.at(name === 'last_contact' ? 0 : -1) ?? null).toBe(expected === null ? null : Number(expected)); // 近的在前
        else if (expected !== null) expect(fromRecords, `${row.id} ${path} 的记录`).toBeCloseTo(Number(expected), 1);
      }
    }, AT_ONCE);
  }, 120_000);

  test('在不在一个客群里，和手写 SQL 相同，逐条件的证据也对得上', async () => {
    const { rows } = await db.query<{ id: string; payroll: boolean; affluent: boolean; unasked: boolean }>(`SELECT c.customer_id AS id, ${inPayroll} AS payroll, coalesce(${assets(3)} >= 500000, false) AS affluent, ${inUnasked} AS unasked
      FROM customer c WHERE customer_id >= 900000000 OR customer_id % 40 = 0`);
    for (const segment of ['payroll', 'affluent', 'unasked'] as const) expect(new Set(rows.map((r) => r[segment])).size, segment).toBe(2); // 在和不在的都有
    await inParallel(rows, async ({ id, payroll, affluent, unasked }) => {
      for (const [name, isIn] of [['PayrollCustomer', payroll], ['AffluentCustomer', affluent], ['UnaskedCustomer', unasked]] as const) {
        const { body } = await tryOn(`segments/${name}`, id);
        expect(body, `${id} ${name}`).toMatchObject({ kind: 'member', isMember: isIn });
        if (body.kind === 'member' && name === 'PayrollCustomer') expect(body.conditions[0]!.records.some((r) => r.counted), id).toBe(isIn);
      }
    }, AT_ONCE);
  });

  // 900000111：60 周岁，一笔 10 天后到期的整存整取。见 src/synth/golden.ts
  test('记录写清楚哪一格没满足，只给折算后的数，不带日期和客户号', async () => {
    const caller = '900000111';
    expect((await tryOn('derived/age', caller)).body).toEqual({ kind: 'value', value: '60 周岁', records: [] });
    expect((await tryOn('derived/daysToMaturity', caller)).body).toEqual({ kind: 'records', records: [{ counted: true, cells: [{ text: '10 天后到期', met: true }] }] });
    expect((await tryOn('segments/NearMaturityTimeDepositCustomer', caller)).body).toEqual({
      kind: 'member', isMember: true, conditions: [{
        text: '持有 0 至 30 天内到期的定期存款', status: 'met', shown: '1 笔，最近一笔 10 天后到期',
        records: [{ counted: true, cells: [{ text: '整存整取', met: true }, { text: '10 天后到期', met: true }] }],
      }],
    });
    expect((await tryOn('functions/demand_deposit_total', caller)).body).toEqual({
      kind: 'value', value: '0 元', records: [{ counted: false, cells: [{ text: '整存整取', met: false }, { text: '50,000 元', met: true }] }],
    });
    // 答复说的是哪个活动，写活动的名称
    const [{ id: refuser }] = (await db.query<{ id: string }>("SELECT min(customer_id) AS id FROM feedback WHERE campaign = 'PensionWeek' AND outcome = 'declined'")).rows as [{ id: string }];
    const refused = (await tryOn('segments/UnaskedCustomer', refuser)).body;
    expect(refused).toMatchObject({ kind: 'member', isMember: false, conditions: [
      { text: '不属于代发工资客户（近 60 天内有代发工资入账）' },
      { text: '没有对养老理财体验周的采纳或婉拒', status: 'not_met', records: [{ counted: true, cells: [{ text: '养老理财体验周', met: true }, { text: '婉拒', met: true }] }] },
    ] });
    // 隔着产品看的，写产品名称
    const [{ id: holder }] = (await db.query<{ id: string }>("SELECT min(customer_id) AS id FROM holding JOIN product USING (product_id) WHERE product_name = '信用卡白金卡'")).rows as [{ id: string }];
    const cards = (await tryOn('functions/platinum_card_count', holder)).body;
    expect(cards).toMatchObject({ kind: 'value', value: '1 笔' });
    if (cards.kind === 'value') expect(cards.records.filter((r) => r.counted)).toEqual([{ counted: true, cells: [{ text: '信用卡白金卡', met: true }] }]);
    // “或”写在一格里，有一样满足就算
    expect((await tryOn('functions/due_or_large', caller, { days: 30 })).body).toEqual({
      kind: 'value', value: '1 笔', records: [{ counted: true, cells: [{ text: '10 天后到期，50,000 元', met: true }] }],
    });
    // 900000004：近 30 天内打过两次电话
    const contacted = (await tryOn('functions/phone_contacts', '900000004', { days: 10 })).body;
    expect(contacted).toEqual({
      kind: 'value', value: '1 次', records: [
        { counted: true, cells: [{ text: '电话', met: true }, { text: '5 天前', met: true }] }, { counted: false, cells: [{ text: '电话', met: true }, { text: '29 天前', met: false }] },
      ],
    });
    expect(JSON.stringify(contacted)).not.toMatch(/\d{4}-\d{2}|\d{9}/);
    // 条件多套一层，写成别的样子，该打勾的还是这些；客户号前面多写了 0，还是这一位
    expect((await tryOn('functions/recent_calls', '900000004')).body).toEqual(contacted);
    expect((await tryOn('functions/phone_contacts', '0900000004', { days: 10 })).body).toEqual(contacted);
    // 直接拿日期算的，也不把日期给出去
    expect((await tryOn('functions/latest_maturity', caller)).body).toEqual({ kind: 'value', value: '10 天后', records: [{ counted: true, cells: [{ text: '到期日在 10 天后', met: true }] }] });
    // 从来没有触达过，最近一次就没有值，不能当成 0 天
    expect((await tryOn('functions/last_contact', caller)).body).toEqual({ kind: 'value', value: null, records: [] });
  });
});

test('名字、参数、客户号不对的，说得出错在哪里', async () => {
  const refused = async (path: string, body?: unknown) => { const r = await request<{ error?: string }>(path, body); return [r.status, r.body.error]; };
  expect(await refused('/functions/nothing/spread')).toEqual([404, '没有 nothing 这个函数']);
  expect(await refused('/derived/amount/spread')).toEqual([404, '没有 amount 这种换算']);
  expect(await refused('/segments/Customer/trial', { customer_id: '1' })).toEqual([404, '没有 Customer 这个客群']);
  expect(await refused('/campaigns/PensionWeek/trial', { customer_id: '1' })).toEqual([404, '没有这个接口']);
  for (const days of ['0', '366', '30.5', 'x', '']) expect(await refused(`/functions/phone_contacts/spread?days=${days}`), days).toEqual([400, '天数要填 1 到 365 之间的整数']);
  expect(await refused('/functions/phone_contacts/spread')).toEqual([400, '天数要填 1 到 365 之间的整数']);
  expect(await refused('/functions/phone_contacts/spread?days=30&months=3')).toEqual([400, 'phone_contacts 没有 months 这个参数']);
  expect(await refused('/functions/phone_contacts/trial', { customer_id: '1', params: { days: true } })).toEqual([400, '天数要填 1 到 365 之间的整数']);
  expect(await refused('/functions/phone_contacts/trial', { customer_id: '1 OR 1=1', params: { days: 30 } })).toEqual([400, '客户号是 1 到 18 位数字']);
  expect(await refused('/functions/phone_contacts/trial', { customer_id: '999999999999', params: { days: 30 } })).toEqual([404, '没有这位客户，核对一下客户号']);
  expect((await refused('/functions/phone_contacts/trial', { customer_id: 1360 }))[0]).toBe(400);
});

describe('抽候选，和手写的本体比', () => {
  const directory = join(BUILD_DIR, 'platform-test-extract');
  let extraction: Extraction;
  beforeAll(async () => { extraction = await extract(pool, stack); });
  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  test('绑定了表的都抽得到，视图说得出为什么没有抽；多抽的都是本体里没有绑定的', () => {
    const { candidates, scores, values } = extraction.tables;
    expect(scores.flatMap((s) => s.missed.map((m) => [m.name, m.reason]))).toEqual([
      ['Answer', 'last_answer 是视图，没有抽'],
      ...NAMED_ONLY.products.map((name) => [name, 'product.product_class 里没有出现过这个取值']),
      ...[['answer', 'outcome'], ['answerDate', 'feedback_date'], ['answerAbout', 'campaign'], ['answerOf', 'customer_id'], ['hasAnswer', 'customer_id'], ['daysSinceAnswer', 'feedback_date']]
        .map(([name, column]) => [name, `last_answer.${column} 没有抽：在视图里，是从别的表算出来的`]),
    ]);
    const extra = Map.groupBy(candidates.filter((c) => c.ontology === null), (c) => c.table);
    expect(extra.get('feedback')!.map((c) => [c.kind, c.kind === 'class' ? null : c.column]).sort()).toEqual([['derived', 'feedback_date'], ['inverse', 'customer_id'], ['property', 'created_at']]);
    expect([...extra.keys()].sort()).toEqual(['appointment', 'feedback', 'inquiry']);
    expect(extra.get('appointment')!.map((c) => [c.kind, c.kind === 'class' ? null : c.column]).sort()).toEqual([['derived', 'appointment_date'], ['inverse', 'customer_id'], ['property', 'created_at']]);
    expect(extra.get('inquiry')!.map((c) => [c.kind, c.kind === 'class' ? null : c.column]).sort()).toEqual([['inverse', 'customer_id'], ['property', 'created_at']]);
    // 这个库里只有几条反馈，看不出答复固定是四种。视图里的那三种也跟着看不到
    expect([values.reference, values.found, values.extra]).toEqual([28, 7, []]);
    expect(values.missed.map((v) => [v.property, v.reason]).sort()).toEqual([
      ...Array(3).fill(['answer', '最后的答复没有抽到']), ...Array(2).fill(['appointmentKind', '没有数据，看不到取值']), ...Array(6).fill(['declineReason', '没有数据，看不到取值']),
      ...Array(3).fill(['fluctuation', '没有数据，看不到取值']), ...Array(3).fill(['inquiryAnswer', '没有数据，看不到取值']),
      ...Array(4).fill(['outcome', '平均一种取值不到 10 行，看不出是固定的几种']),
    ]);
    expect([extraction.release, extraction.asOf, extraction.datasetAsOf]).toEqual([releaseId, AS_OF, AS_OF]);
  });

  test('客群满足的人数，函数有记录的人数，和手写 SQL 相同', async () => {
    const counted = async (where: string) => Number((await db.query<{ n: string }>(`SELECT count(*) AS n FROM customer c WHERE ${where}`)).rows[0]!.n);
    const reachOf = (...rules: string[]) => {
      const found = extraction.rules.candidates.filter((c) => JSON.stringify(c.places.map((p) => p.rule).sort()) === JSON.stringify(rules));
      expect(found, rules.join()).toHaveLength(1);
      return found[0]!.reach;
    };
    const heldOf = (...classes: string[]) => holdings('count(*)', `p.product_class IN (${classes.map((c) => `'${c}'`).join()})`);
    const [card, noDeposit] = [await counted(`${heldOf('CreditCard')} > 0`), await counted(`${heldOf('TimeDeposit', 'LumpSumDeposit', 'InstallmentDeposit')} = 0`)];
    for (const n of [card, noDeposit]) expect(n).toBeGreaterThan(0);
    expect(reachOf('R-25', 'R-26', 'R-27')).toEqual([{ params: {}, customers: card }]);
    expect(reachOf('R-21', 'R-22')).toEqual([{ params: {}, customers: noDeposit }]);
    expect(reachOf('R-14', 'R-19')).toEqual([{ params: {}, customers: await counted(`${heldOf('DemandDeposit')} > 0`) }]);
    expect(reachOf('CardContactPolicy', 'DepositContactPolicy', 'WealthContactPolicy')).toEqual([{ params: { days_since_contact: 30 }, customers: await counted(`${connected(30)} > 0`) }]);
    expect(reachOf('HighFrequencySpender', 'R-26', 'R-28').toSorted((a, b) => a.customers - b.customers)).toEqual(await Promise.all([30, 90].map(async (days) => (
      { params: { days_since_txn: days }, customers: await counted(`${spent('count(*)', days)} > 0`) }))));
  });

  test('没有口径用到的四个函数，不到两个活动写了同样条件的九个客群，漏抽，写明原因', () => {
    const { scores } = extraction.rules;
    expect(scores.map((s) => [s.kind, s.matched, s.reference])).toEqual([['segment', 4, 13], ['function', 7, 11]]);
    expect(Object.fromEntries(scores.flatMap((s) => s.missed.map((m) => [m.name, m.reason])))).toEqual({
      ...Object.fromEntries(['HighFrequencySpender', 'UnaskedCustomer'].map((name) => [name, '没有活动用到'])),
      ...Object.fromEntries(['DormantCustomer', 'FundCustomer', 'NearRetirementCustomer', 'NewCustomer', 'SeniorCustomer', 'WealthProductMaturityCustomer', 'YoungCustomer'].map((name) => [name, '只有 1 个活动用到，两个以上才提'])),
      ...Object.fromEntries(['due_or_large', 'last_contact', 'latest_maturity', 'recent_calls'].map((name) => [name, '没有口径用到'])),
    });
  });

  test('再抽一遍，写出来的两份文件逐字节相同', async () => {
    const written = (e: Extraction) => Object.values(writeExtraction(e, directory)).map((path) => readFileSync(path, 'utf8'));
    const first = written(extraction);
    expect(JSON.parse(first[0]!)).toEqual(extraction);
    expect(written(await extract(pool, stack))).toEqual(first);
  });
});

test('只读：上面全部查过一遍，库里什么都没有变', async () => {
  expect(await contentsOf(db)).toEqual(before);
});

// 会改数据，放在最后
test('活动能联系几位：提交了动作、换了一份数据、换了基准日才重新算', async () => {
  const campaign = 'PensionWeek';
  const stored = async () => (await request<Ontology>('')).body.campaigns.find((c) => c.name === campaign)!.contactable;
  const fresh = async () => (await request<Contactable>('/contactable')).body.counts[campaign]!;
  const first = await fresh();
  expect(await stored()).toBe(first);

  const { rows } = await db.query<{ id: string }>(`SELECT customer_id AS id FROM customer c WHERE manager_id = '1001' AND $1::date IS NOT NULL AND ${contactableSql(campaign)} LIMIT 1`, [AS_OF]);
  const id = rows[0]!.id;
  await toolbox(pool, stack).submit(await openSession(pool, id, '1001', { kind: 'inquiry' }), 'opt_out', { quote: '别打了' });
  expect(await stored()).toBeNull();
  expect([await fresh(), await stored()]).toEqual([first - 1, first - 1]);

  await db.query('UPDATE customer SET marketing_opt_out = false WHERE customer_id = $1', [id]); // 不经过动作，看不出来，还是存着的
  expect(await fresh()).toBe(first - 1);
  await db.query('UPDATE app.dataset_info SET generated_at = clock_timestamp()'); // 重新生成数据时会写它
  expect(await stored()).toBeNull();
  expect(await fresh()).toBe(first);

  await activate(db, releaseId, '2026-12-27', stack);
  expect(await stored()).toBeNull();
  expect((await request<Contactable>('/contactable')).body.as_of).toBe('2026-12-27');
});
