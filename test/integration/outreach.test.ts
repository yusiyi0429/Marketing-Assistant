// 主动联系：首页、名单、打之前的再核对、约好的下次联系，见实施计划第 16 节 M8。用自己的一套进程和临时库。
// 名单里有谁、怎么排，拿手写的 SQL 核对，不从绑定生成。边界上的客户都是黄金客户（src/synth/golden.ts），归 1001。
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Client, Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { assistant } from '../../src/agents/assistant.ts';
import type { CallList, Candidacy, Guide, Home, Recommendations, Reply } from '../../src/api.ts';
import { BUILD_DIR, DATA_NS } from '../../src/config.ts';
import { openPool } from '../../src/db/client.ts';
import { stackOn, stopJava } from '../../src/engine/processes.ts';
import { activate, createRelease } from '../../src/engine/release.ts';
import { scripted } from '../../src/llm/scripted.ts';
import { createApp } from '../../src/server/app.ts';
import { select, shorten } from '../../src/sparql.ts';
import { toolbox } from '../../src/tools/tools.ts';
import { contactableSql, ORACLE } from '../oracle.ts';
import { temporaryDatabase } from './helpers.ts';

const AS_OF = '2026-12-28';
const stack = stackOn('-outreach-test', { fuseki: 33051, ontop: 38095, checker: 33052, trial: 38117 }, join(BUILD_DIR, 'outreach-test-releases'));
let db: Client;
let drop: () => Promise<void>;
let pool: Pool;
let app: ReturnType<typeof createApp>;
let releaseId: number;

beforeAll(async () => {
  ({ db, drop } = await temporaryDatabase('outreach_test', { customers: 2_000, seed: 5, asOf: AS_OF }));
  releaseId = (await createRelease(db, { createdBy: '经办人', reviewedBy: '复核人' }, stack)).id;
  await activate(db, releaseId, AS_OF, stack);
  pool = openPool('outreach_test');
  const tools = toolbox(pool, stack);
  app = createApp(pool, tools, assistant(pool, tools, scripted([]).llm), stack);
});
afterAll(async () => {
  await Promise.all([stack.fuseki, stack.ontop, stack.checker, stack.trial].map(stopJava));
  await pool.end();
  await drop();
  rmSync(stack.releases, { recursive: true, force: true });
});

async function request<T>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
  const res = await app.request(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }) });
  return { status: res.status, body: await res.json() as T };
}
const ok = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
  const { status, body: answer } = await request<T>(method, path, body);
  expect(status, JSON.stringify(answer)).toBeLessThan(300);
  return answer;
};
const home = (manager = '1001') => ok<Home>('GET', `/api/operators/${manager}/home`);
const list = (campaign: string, manager = '1001') => ok<CallList>('GET', `/api/operators/${manager}/campaigns/${campaign}/customers`);
const listed = async (campaign: string, customer: string) => (await list(campaign)).customers.find((c) => c.customer_id === customer);
const candidate = (campaign: string, customer: string) => ok<Candidacy>('POST', `/api/operators/1001/campaigns/${campaign}/customer`, { customer_id: customer });
const openAs = (manager: string, customer: string, entry: object) => request<{ session_id?: string; error?: string }>('POST', '/api/sessions', { operator_id: manager, customer_id: customer, ...entry });
/** 不写 entry，就是客户来问。 */
const open = async (customer: string, entry: object = { kind: 'inquiry' }) => {
  const { status, body } = await openAs('1001', customer, entry);
  expect(status, body.error).toBe(201);
  return `/api/sessions/${body.session_id}`;
};
const from = (campaign: string) => ({ kind: 'outreach', campaign });
/** 打不了的，返回状态码和原因。 */
const refused = async (customer: string, entry: object = { kind: 'outreach' }) => { const { status, body } = await openAs('1001', customer, entry); return [status, body.error]; };
const submit = (session: string, action: string, params: object) => ok(`POST`, `${session}/actions/${action}`, { params });
const recommended = async (session: string) => {
  const { items, suppressed } = await ok<Recommendations>('GET', `${session}/recommendations`);
  return [items.map((i) => i.campaign), Object.fromEntries(suppressed.map((s) => [s.campaign, [s.reason, s.by]]))];
};
const dueOf = async (customer: string) => (await home()).appointments.find((a) => a.customer_id === customer);
const contextOf = async (session: string) => (await db.query(
  'SELECT context FROM app.recommendation WHERE session_id = $1 ORDER BY recommendation_id DESC LIMIT 1', [session.split('/').at(-1)])).rows[0].context;

// ---------- 手写的 SQL，客户表叫 c，基准日是 $1 ----------

const missed = `(SELECT count(*) FROM contact t WHERE t.customer_id = c.customer_id AND t.channel = 'phone' AND t.contact_date = $1::date AND NOT t.connected)`;
const dueIn = `(SELECT min(h.maturity_date) - $1::date FROM holding h WHERE h.customer_id = c.customer_id AND h.maturity_date >= $1::date AND h.maturity_date <= $1::date + 30)`;
const demand = `(SELECT sum(h.amount) FROM holding h JOIN product p USING (product_id) WHERE h.customer_id = c.customer_id AND p.product_class = 'DemandDeposit')`;
const average = `(SELECT avg(a.avg_aum) FROM asset_monthly a WHERE a.customer_id = c.customer_id AND a.month IN (DATE '2026-09-01', DATE '2026-10-01', DATE '2026-11-01'))`;
const MEASURES: Record<string, string> = { LargeCertificate: demand, IdleCashToWealth: demand, AffluentWealthInvite: average };
/** 30 天内到期的存款或理财，最近的那一笔。 */
const nearest = `(SELECT p.product_name AS name, h.amount::float8 AS amount, h.maturity_date - $1::date AS due_in FROM holding h JOIN product p USING (product_id)
  WHERE h.customer_id = c.customer_id AND h.maturity_date BETWEEN $1::date AND $1::date + 30 ORDER BY h.maturity_date, h.amount DESC, h.holding_id LIMIT 1)`;
const ageNow = "date_part('year', age($1::date, c.birth_date))::int";
const connected = `(SELECT count(*) FROM contact t WHERE t.customer_id = c.customer_id AND t.channel = 'phone' AND t.connected AND $1::date - t.contact_date BETWEEN 0 AND 29)`;

describe('首页和名单，和手写 SQL 相同', () => {
  const QUOTAS: Record<string, number> = { AffluentWealthInvite: 600, LargeCertificate: 1_200, PlatinumUpgrade: 300 };
  const MANAGERS = ['1001', '1002', '1003', '1004'];
  /** 照实施计划第 6.5 节的优先级，从高到低，一样高的按名字。 */
  const BY_PRIORITY = ['PensionWeek', 'AffluentWealthInvite', 'WealthMaturityRenewal', 'TimeDepositRenewal', 'LargeCertificate', 'PensionAccountGift', 'IdleCashToWealth', 'PlatinumUpgrade',
    'PayrollTimeDeposit', 'FirstCardOffer', 'NewCustomerDeposit', 'SeniorDepositCare', 'FundTopUp', 'WealthCheckup', 'FundAutoInvest', 'CardInstallment', 'FrequentSpenderCashback',
    'CardReactivation', 'PayrollBenefits', 'DormantWakeup'];
  /** 30 天内有到期的，今天没接通不到 2 次，按首页的先后。能不能联系另外看。 */
  const maturing = async (manager: string) => (await db.query<{ id: string; age: number; name: string; amount: number; due_in: number }>(
    `SELECT c.customer_id AS id, ${ageNow} AS age, m.* FROM customer c CROSS JOIN LATERAL ${nearest} m
     WHERE c.manager_id = $2 AND ${missed} < 2 ORDER BY ${missed} > 0, due_in, c.customer_id`, [AS_OF, manager])).rows;
  /** 名单本来的样子，按先后。 */
  const expected = async (manager: string, campaign: string) => (await db.query<{ id: string; due: number | null; measure: number | null; missed: number; connected: number }>(
    `SELECT c.customer_id AS id, ${dueIn} AS due, (${MEASURES[campaign] ?? 'NULL'})::float8 AS measure, ${missed}::int AS missed, ${connected}::int AS connected
     FROM customer c WHERE c.manager_id = $2 AND ${contactableSql(campaign)} AND ${missed} < 2
     ORDER BY ${missed} > 0, due NULLS LAST, measure DESC NULLS LAST, c.customer_id`, [AS_OF, manager])).rows;

  beforeAll(async () => {
    // 今天打过没有接通的，有的一次有的两次；答复过的，离今天有远有近
    await db.query(`INSERT INTO contact (customer_id, channel, contact_date, connected) SELECT customer_id, 'phone', $1, false FROM customer, generate_series(1, 2) n
      WHERE customer_id < 900000001 AND customer_id % 7 = 0 AND (n = 1 OR customer_id % 21 = 0)`, [AS_OF]);
    await db.query(`INSERT INTO feedback (customer_id, session_id, campaign, rule_id, rule_version, outcome, feedback_date)
      SELECT customer_id, gen_random_uuid(), k.name, 'R-0', 1, (ARRAY['accepted', 'declined', 'callback', 'not_mentioned'])[1 + customer_id % 4], $1::date - (customer_id % 120)::int
      FROM customer, unnest(ARRAY['LargeCertificate', 'PlatinumUpgrade', 'AffluentWealthInvite', 'SeniorDepositCare']) k (name) WHERE customer_id < 900000001 AND customer_id % 5 = 0`, [AS_OF]);
  });

  test('每位客户经理、每个活动：名单一位不差，先后也一样，每行的数对得上', async () => {
    const { rows: campaigns } = await db.query<{ campaign: string; quota: number; used: number }>(
      `SELECT campaign, count(*)::int AS used FROM (SELECT DISTINCT ON (customer_id, campaign) campaign, outcome FROM feedback WHERE outcome <> 'not_mentioned' ORDER BY customer_id, campaign, feedback_id DESC) f
       WHERE outcome = 'accepted' GROUP BY campaign`);
    const seen = { rows: 0, missed: 0, due: 0, measured: 0, soon: 0 };
    for (const manager of MANAGERS) {
      const page = await home(manager);
      expect(page).toMatchObject({ release: releaseId, as_of: AS_OF, appointments: [] });
      expect(page.campaigns).toHaveLength(20);
      expect(page.campaigns.map((c) => c.days_left)).toEqual(page.campaigns.map((c) => c.days_left).toSorted((a, b) => a - b)); // 快截止的在前
      const { rows: answered } = await db.query<{ campaign: string; n: number }>(
        `SELECT campaign, count(DISTINCT customer_id)::int AS n FROM feedback JOIN customer USING (customer_id) WHERE manager_id = $1 AND outcome <> 'not_mentioned' GROUP BY campaign`, [manager]);
      const reach = new Map<string, string[]>();
      const pages: CallList[] = [];
      for (const { campaign, contacted, contactable, quota_left: left } of page.campaigns) {
        const [{ customers, ...about }, rows] = [await list(campaign, manager), await expected(manager, campaign)];
        expect(customers.map((c) => c.customer_id), `${manager} ${campaign}`).toEqual(rows.map((r) => r.id));
        expect(customers.map((c) => [c.maturing?.due_in ?? null, c.missed_today, c.connected_calls])).toEqual(rows.map((r) => [r.due, r.missed, r.connected]));
        for (const [i, r] of rows.entries()) if (r.measure === null) expect(customers[i]!.measure).toBeNull(); else expect(customers[i]!.measure).toBeCloseTo(r.measure, 2);
        expect([contactable, contacted]).toEqual([rows.length, answered.find((a) => a.campaign === campaign)?.n ?? 0]);
        expect([left, about.quota_left]).toEqual(Array(2).fill(campaign in QUOTAS ? QUOTAS[campaign]! - (campaigns.find((c) => c.campaign === campaign)?.used ?? 0) : null));
        for (const { id } of rows) reach.set(id, [...reach.get(id) ?? [], campaign]);
        pages.push({ customers, ...about });
        seen.rows += rows.length;
        seen.missed += rows.filter((r) => r.missed > 0).length;
        seen.due += rows.filter((r) => r.due !== null).length;
        seen.measured += rows.filter((r) => r.measure !== null).length;
      }
      for (const { customers } of pages) for (const c of customers) expect(c.other_campaigns, c.customer_id).toBe(reach.get(c.customer_id)!.length - 1);
      // 钱快到期、没有约过的：能为哪个活动联系的才算，先讲优先级最高的那个，点下去就联系得了
      const soon = (await maturing(manager)).filter(({ id }) => reach.has(id));
      expect(page.due_soon, manager).toEqual({ total: soon.length, customers: soon.slice(0, 8).map(({ id, age, ...m }) => (
        { customer_id: id, age, maturing: m, campaign: BY_PRIORITY.find((k) => reach.get(id)!.includes(k)), campaigns: reach.get(id)!.length })) });
      for (const c of page.due_soon.customers) expect((await openAs(manager, c.customer_id, from(c.campaign))).status, c.customer_id).toBe(201);
      seen.soon += soon.length;
    }
    for (const [what, n] of Object.entries(seen)) expect(n, what).toBeGreaterThan(50); // 每一种排法都真的排到过
    // 全行一共多少个，加起来不多不少
    const all = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM customer c WHERE ${contactableSql('SeniorDepositCare')} AND ${missed} < 2`, [AS_OF]);
    expect((await Promise.all(MANAGERS.map((m) => list('SeniorDepositCare', m)))).reduce((sum, l) => sum + l.customers.length, 0)).toBe(all.rows[0]!.n);
  }, 120_000);

  test('名单写明照什么排；30 天内有几笔到期的，给最近的那一笔', async () => {
    expect((await list('AffluentWealthInvite')).order).toEqual({ label: '近 3 个整月平均资产', unit: '元' });
    expect((await list('PensionWeek')).order).toBeNull();
    expect((await listed('PensionWeek', '900000111'))!.maturing).toEqual({ name: '整存整取三个月', amount: 50_000, due_in: 10 });
  });

  test('工号、活动、客户不对的，说得出错在哪里；别人名下的客户看不到', async () => {
    const path = '/api/operators/1001/campaigns/PensionWeek/customer';
    expect(await request('GET', '/api/operators/9999/home')).toEqual({ status: 404, body: { error: '没有这个工号，请重新签入' } });
    expect(await request('GET', '/api/operators/1001/campaigns/X/customers')).toEqual({ status: 404, body: { error: '没有 X 这个活动' } });
    expect(await request('POST', path, { customer_id: '12a' })).toEqual({ status: 400, body: { error: '客户号是 1 到 18 位数字' } });
    expect(await request('POST', path, { customer_id: '999999999999' })).toEqual({ status: 404, body: { error: '没有这位客户，核对一下客户号' } });
    const { rows: [other] } = await db.query<{ id: string; manager: string }>("SELECT customer_id AS id, manager_name || '（' || manager_id || '）' AS manager FROM customer JOIN manager USING (manager_id) WHERE manager_id = '1002' LIMIT 1");
    const answer = { status: 403, body: { error: `这位客户不在你名下，归客户经理${other!.manager}` } };
    expect(await request('POST', path, { customer_id: other!.id })).toEqual(answer);
    for (const entry of [{ kind: 'inquiry' }, { kind: 'outreach' }, from('PensionWeek')]) expect(await openAs('1001', other!.id, entry)).toEqual(answer);
  });
});

describe('名单里的一位', () => {
  test('为什么适合，为什么排在这里，核对了什么', async () => {
    const customers = (await list('PensionWeek')).customers.map((c) => c.customer_id);
    const { conditions, ...about } = await candidate('PensionWeek', '900000111');
    expect(about).toEqual({
      release: releaseId, as_of: AS_OF, customer_id: '900000111', campaign: 'PensionWeek', label: '养老理财体验周', suitable: true, contactable: true,
      checks: [
        { text: '约好了日子的，日子已经到了', shown: '没有约过', status: 'met' }, { text: '今天没接通的不到 2 次', shown: '没接通 0 次', status: 'met' },
        { text: '活动还有名额', shown: '不限名额', status: 'met' },
      ],
      place: { rank: customers.indexOf('900000111') + 1, of: customers.length, reason: '整存整取三个月 10 天后到期，30 天内有到期的排在前面' },
    });
    expect(conditions.map((c) => [c.layer, c.status])).toEqual([...Array(2).fill(['eligibility', 'met']), ...Array(3).fill(['policy', 'met']), ...Array(4).fill(['contact', 'met'])]);
  });

  test('89 天前婉拒过的不在名单里，看得出差在哪一条；满 90 天的在', async () => {
    const [recent, longAgo] = ['900000016', '900000017'];
    expect([await listed('PensionWeek', recent), (await listed('PensionWeek', longAgo))?.customer_id]).toEqual([undefined, longAgo]);
    const { suitable, contactable, place, conditions } = await candidate('PensionWeek', recent);
    expect([suitable, contactable, place, conditions.filter((c) => c.status !== 'met').map((c) => [c.layer, c.text])]).toEqual([true, false, null, [['contact', '近 90 天内没有对这个活动的采纳或婉拒']]]);
    expect(await refused(recent, from('PensionWeek'))).toEqual([409, expect.stringMatching(/^现在不能为养老理财体验周联系这位客户，没有满足：近 90 天内没有对这个活动的采纳或婉拒（1 条/)]);
    await open(longAgo, from('PensionWeek'));
  });
});

describe('打之前再核对', () => {
  test('谢绝营销的打不了；自己来问的不受限', async () => {
    expect(await refused('900000002', from('PensionWeek'))).toEqual([409, '现在不能为养老理财体验周联系这位客户，没有满足：未谢绝营销（谢绝营销）']);
    expect((await db.query("SELECT count(*)::int AS n FROM app.session WHERE customer_id = 900000002")).rows).toEqual([{ n: 0 }]);
    expect(await recommended(await open('900000002'))).toEqual([[], {}]);
  });

  test('会话里写着从哪里来的。写错的不收', async () => {
    const session = await open('900000111', from('PensionWeek'));
    expect((await db.query('SELECT kind, campaign FROM app.session WHERE session_id = $1', [session.split('/').at(-1)])).rows).toEqual([{ kind: 'outreach', campaign: 'PensionWeek' }]);
    expect(await refused('900000111', { kind: 'inquiry', campaign: 'PensionWeek' })).toEqual([400, '客户来问的不能写 campaign，从活动的名单来的 kind 要写 outreach']);
    expect(await refused('900000111', from('X'))).toEqual([400, '没有 X 这个活动']);
    for (const entry of [{}, { campaign: 'PensionWeek' }, { kind: 'visit' }]) expect((await refused('900000111', entry))[0]).toBe(400);
    expect(await refused('900000111')).toEqual([409, '没有和这位客户约好今天联系，要从活动的名单里联系']);
  });

  test('今天没接通 1 次的排到最后，还能打；2 次的今天不列、不能打', async () => {
    const [customer, campaign] = ['900000010', 'PensionWeek']; // 定期今天到期，本来排在最前面
    const place = async () => (await candidate(campaign, customer)).place!.rank;
    const untried = async () => (await list(campaign)).customers.filter((c) => c.missed_today === 0).length;
    const count = async () => (await home()).campaigns.find((c) => c.campaign === campaign)!.contactable;
    const total = await count();
    expect(await place()).toBe(1);
    await submit(await open(customer, from(campaign)), 'log_contact', { connected: false });
    expect([(await listed(campaign, customer))!.missed_today, await place(), await count()]).toEqual([1, await untried() + 1, total]); // 前面都是今天没有打过的
    expect((await candidate(campaign, customer)).place!.reason).toMatch(/^今天没接通过 1 次，排在最后几位；整存整取三个月今天到期/);
    await submit(await open(customer, from(campaign)), 'log_contact', { connected: false });
    expect([await listed(campaign, customer), await count()]).toEqual([undefined, total - 1]);
    expect(await refused(customer, from(campaign))).toEqual([409, '现在不能联系这位客户，没有满足：今天没接通的不到 2 次（没接通 2 次）']);
    expect((await candidate(campaign, customer)).checks[1]).toMatchObject({ status: 'not_met', shown: '没接通 2 次' });
    // 昨天没接通的不算今天的
    await db.query("UPDATE contact SET contact_date = contact_date - 1 WHERE customer_id = $1 AND NOT connected", [customer]);
    expect(await place()).toBe(1);
    await open(customer, from(campaign));
  });

  test('名额剩 1 个照常；用完了，首页不出现，名单是空的，打不了，推荐里说得出原因', async () => {
    const [customer, campaign] = ['900000181', 'LargeCertificate'];
    // 都是别人名下的客户采纳的：名额全行共用
    const fill = (n: number) => db.query(`INSERT INTO feedback (customer_id, session_id, campaign, rule_id, rule_version, outcome, feedback_date, note)
      SELECT customer_id, gen_random_uuid(), $1, 'R-0', 1, 'accepted', $2::date, '占名额' FROM customer c
      WHERE manager_id <> '1001' AND NOT EXISTS (SELECT FROM feedback f WHERE f.customer_id = c.customer_id AND f.campaign = $1) LIMIT $3`, [campaign, AS_OF, n]);
    const inHome = async () => (await home()).campaigns.find((c) => c.campaign === campaign);
    const { quota_left: left, customers } = await list(campaign);
    const others = async () => (await listed('IdleCashToWealth', '900000131'))!.other_campaigns;
    expect(customers.map((c) => c.customer_id)).toContain(customer);
    await db.query("UPDATE holding SET amount = 250000 WHERE customer_id = 900000131"); // 闲钱理财的客户，也够大额存单的门槛
    const also = await others();
    // 理财 20 天后到期，只有大额存单专享能联系
    await db.query("INSERT INTO holding SELECT 990000002, $1, product_id, 10000, $2::date + 20 FROM product WHERE product_name = '稳健理财 180 天'", [customer, AS_OF]);
    const soonWithout = async (...full: string[]) => (await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM customer c WHERE c.manager_id = '1001' AND ${dueIn} IS NOT NULL AND ${missed} < 2
       AND (${Object.keys(ORACLE).filter((k) => !full.includes(k)).map((k) => `(${contactableSql(k)})`).join(' OR ')})`, [AS_OF])).rows[0]!.n;
    const soon = async () => (await home()).due_soon.total;
    const all = await soon();
    expect(all).toBe(await soonWithout());
    const until = async () => (await ok<Guide>('GET', `/api/campaigns/${campaign}/guide`)).questions.find((q) => q.ask === '活动到哪天？')!.say;

    await fill(left! - 1);
    expect([(await inHome())!.quota_left, (await list(campaign)).customers.length]).toEqual([1, customers.length + 1]);
    expect([await soon(), await until()]).toEqual([all, '1 月 20 日，含当天。名额还剩 1 个，用完为止。']);
    expect(await recommended(await open(customer, from(campaign)))).toEqual([[campaign], {}]);
    await fill(1);
    expect([await inHome(), await list(campaign)]).toEqual([undefined, expect.objectContaining({ quota_left: 0, customers: [] })]);
    expect([await soon(), await until()]).toEqual([await soonWithout(campaign), '1 月 20 日，含当天。名额用完了。']);
    expect(await soon()).toBeLessThan(all);
    expect(await refused(customer, from(campaign))).toEqual([409, '现在不能联系这位客户，没有满足：活动还有名额（还剩 0 个）']);
    expect(await recommended(await open(customer))).toEqual([[], { [campaign]: ['quota', null] }]);
    expect(await others()).toBe(also - 1);
    await db.query("DELETE FROM feedback WHERE note = '占名额'");
    await db.query('DELETE FROM holding WHERE holding_id = 990000002');
    await db.query("UPDATE holding SET amount = 150000 WHERE customer_id = 900000131");
  });
});

describe('约好的下次联系', () => {
  const book = async (session: string, params: object) => submit(session, 'schedule_contact', { reason: '到期前再说', ...params });

  test('前一天哪个名单都不列，也不能打；到了那天在首页上，能打；过了日子的留在最前面，写明过了几天', async () => {
    const customer = '900000009';
    const lists = async () => Promise.all(['PensionWeek', 'TimeDepositRenewal'].map(async (k) => (await listed(k, customer)) !== undefined));
    const soon = async () => (await home()).due_soon.total;
    const total = await soon();
    expect(await lists()).toEqual([true, true]);
    await book(await open(customer, from('PensionWeek')), { date: '+1', campaign: 'PensionWeek' });
    expect([await lists(), await dueOf(customer), await soon()]).toEqual([[false, false], undefined, total - 1]);
    for (const entry of [{ kind: 'outreach' }, from('TimeDepositRenewal')]) {
      expect(await refused(customer, entry)).toEqual([409, '现在不能联系这位客户，没有满足：约好了日子的，日子已经到了（约好 2026-12-29 联系）']);
    }
    expect((await candidate('PensionWeek', customer)).checks[0]).toMatchObject({ status: 'not_met', shown: '约好 2026-12-29 联系' });

    // 再约一次，以最后一次为准
    await book(await open(customer), { date: '+0', time: '15:30', campaign: 'TimeDepositRenewal' });
    expect(await dueOf(customer)).toEqual({
      customer_id: customer, date: AS_OF, days_over: 0, time: '15:30', reason: '到期前再说', campaign: { name: 'TimeDepositRenewal', label: '定期到期续存礼' }, kind: 'inquiry',
      age: 58, demand: 0, maturing: { name: '整存整取三个月', amount: 50_000, due_in: 10 },
    });
    expect([await lists(), await soon()]).toEqual([[true, true], total - 1]); // 名单里有，首页上只在约好的那一边
    await book(await open('900000012'), { date: '+0', time: '09:00' });
    await db.query("UPDATE appointment SET appointment_date = appointment_date - 3 WHERE customer_id = $1 AND appointment_date = $2", [customer, AS_OF]);
    expect((await home()).appointments.map((a) => [a.customer_id, a.days_over, a.campaign?.name ?? null])).toEqual([[customer, 3, 'TimeDepositRenewal'], ['900000012', 0, null]]);
  });

  test('在另一次谈话里记过反馈，或者登记过接通，就算办完。约的那次自己记的、没接通的，都不算', async () => {
    const [answered, called] = ['900000011', '900000007'];
    const booking = await open(answered, from('PensionWeek'));
    await submit(booking, 'log_contact', { connected: true });
    await book(booking, { date: '+0', campaign: 'PensionWeek' });
    await submit(booking, 'log_feedback', { campaign: 'TimeDepositRenewal', outcome: 'not_mentioned' });
    expect(await dueOf(answered)).toBeDefined();
    await submit(await open(answered), 'log_feedback', { campaign: 'TimeDepositRenewal', outcome: 'not_mentioned' });
    expect(await dueOf(answered)).toBeUndefined();

    await book(await open(called, from('PensionWeek')), { date: '+0' });
    await submit(await open(called, { kind: 'outreach' }), 'log_contact', { connected: false });
    expect(await dueOf(called)).toBeDefined();
    const session = await open(called, { kind: 'outreach' });
    await submit(session, 'log_contact', { connected: true });
    expect(await dueOf(called)).toBeUndefined();
    // 打通了接着约下一次，那条是新的
    await book(session, { date: '+0' });
    expect(await dueOf(called)).toBeDefined();
  });

  test('后来在另一次谈话里记过咨询的，也算办完。约的那次自己记的不算', async () => {
    const customer = '900000013';
    const booking = await open(customer);
    await submit(booking, 'log_inquiry', { answer: 'thinking' });
    await book(booking, { date: '+0' });
    await submit(booking, 'log_inquiry', { answer: 'callback' });
    expect(await dueOf(customer)).toBeDefined();
    const session = await open(customer);
    await submit(session, 'log_inquiry', { answer: 'thinking' });
    expect(await dueOf(customer)).toBeUndefined();
    // 接着约下一次，那条是新的
    await book(session, { date: '+0' });
    expect(await dueOf(customer)).toBeDefined();
  });

  test('谢绝营销以后，主动联系时约的不再出现，来问时约的照常', async () => {
    const [ours, theirs] = ['900000005', '900000006'];
    await book(await open(ours, from('PensionWeek')), { date: '+0' });
    await book(await open(theirs), { date: '+0' });
    for (const customer of [ours, theirs]) await submit(await open(customer), 'opt_out', { quote: '别再推销了' });
    expect([await dueOf(ours), (await dueOf(theirs))?.kind]).toEqual([undefined, 'inquiry']);
    expect(await refused(theirs)).toEqual([409, '没有和这位客户约好今天联系，要从活动的名单里联系']);
  });

  test('约好谈的排第一，一开始就讲它；电话次数没有满的，别的照样推', async () => {
    const customer = '900000112';
    await db.query("INSERT INTO holding SELECT 990000001, $1, product_id, 250000, NULL FROM product WHERE product_class = 'DemandDeposit' LIMIT 1", [customer]);
    const names = (await recommended(await open(customer)))[0] as string[];
    const last = names.at(-1)!;
    expect(names.length).toBeGreaterThan(1);
    await book(await open(customer, from(last)), { date: '+0', campaign: last });
    const session = await open(customer, { kind: 'outreach' });
    expect(((await recommended(session))[0] as string[])[0]).toBe(last);
    expect(await contextOf(session)).toMatchObject({ campaign: last, appointment_only: false });
    await db.query('DELETE FROM holding WHERE holding_id = 990000001');
  });

  test('电话次数满了，约好的日子到了照样能打，只谈约好的那个；没有写谈什么的，一个活动都不推', async () => {
    const [customer, blocked] = ['900000004', { TimeDepositRenewal: ['appointment_only', '养老理财体验周'] }]; // 近 30 天接通 2 次，理财类满了，存款类还差 1 次
    expect(await refused(customer, from('PensionWeek'))).toEqual([409, expect.stringMatching(/近 30 天内接通的电话触达少于 2 次（2 次/)]);
    const booking = await open(customer, from('TimeDepositRenewal'));
    await book(booking, { date: '+0', campaign: 'PensionWeek' });
    expect(await listed('PensionWeek', customer)).toBeUndefined(); // 名单还是照规则来
    const session = await open(customer, { kind: 'outreach' });
    expect(await recommended(session)).toEqual([['PensionWeek'], blocked]);
    expect(await contextOf(session)).toEqual({ campaign: 'PensionWeek', quota_full: [], appointment_only: true, answered: [] });
    const { items: [item] } = await ok<Recommendations>('GET', `${session}/recommendations`);
    expect(item!.conditions.filter((c) => c.status !== 'met')).toMatchObject([{ layer: 'contact', text: '近 30 天内接通的电话触达少于 2 次', waived: true }]);
    // 谈到一半登记了接通，还是只谈这一个
    await submit(session, 'log_contact', { connected: true });
    expect(await recommended(session)).toEqual([['PensionWeek'], {}]); // 第 3 次，存款类也满了

    await book(session, { date: '+0' });
    const silent = await open(customer, { kind: 'outreach' });
    expect(await recommended(silent)).toEqual([[], {}]);
    await db.query("DELETE FROM contact WHERE customer_id = $1 AND contact_id > 1000000000000 - 1", [customer]);
    expect(await recommended(silent)).toEqual([[], { TimeDepositRenewal: ['appointment_only', null] }]);
    // 客户自己来问的只看适不适合，电话次数满了也给
    expect(await recommended(await open(customer))).toEqual([['PensionWeek', 'TimeDepositRenewal'], {}]);
  });

  test('约过的每一条，经 Ontop 查到的和表里的一样。开发库里可能一条都没有，在这里对', async () => {
    const { rows } = await db.query<Record<string, string | null>>(`SELECT appointment_id::text AS id, 'customer/' || customer_id AS customer, appointment_date AS date, appointment_time::text AS time,
      campaign, reason, kind, session_id::text AS session FROM appointment ORDER BY appointment_id::text COLLATE "C"`);
    expect(rows.filter((r) => r.time !== null).length * rows.filter((r) => r.campaign === null).length).toBeGreaterThan(0);
    const found = await select(stack.ontop.endpoint, `SELECT * WHERE { ?a a :Appointment ; :appointmentOf ?customer ; :appointmentDate ?date ; :appointmentReason ?reason ; :appointmentKind ?kind ; :bookedIn ?session
      OPTIONAL { ?a :appointmentTime ?time } OPTIONAL { ?a :appointmentAbout ?campaign } } ORDER BY STR(?a)`);
    expect(found.map((r) => ({ ...r, a: undefined, id: r.a!.split('/').at(-1), customer: r.customer!.replace(DATA_NS, ''), campaign: r.campaign ? shorten(r.campaign) : null, time: r.time ?? null })))
      .toEqual(rows.map((r) => ({ ...r, a: undefined })));
  });
});

describe('一次谈话里推荐哪几个', () => {
  test('长辈存款关怀的名单里进来，不出现理财和基金；财富体检的，不出现具体产品', async () => {
    expect(await recommended(await open('900000111', from('SeniorDepositCare')))).toEqual([['SeniorDepositCare', 'TimeDepositRenewal'], { PensionWeek: ['not_alongside', '长辈存款关怀'] }]);
    expect(await recommended(await open('900000261', from('WealthCheckup')))).toEqual([['WealthCheckup'], {
      AffluentWealthInvite: ['not_alongside', '财富体检'], PlatinumUpgrade: ['not_alongside', '财富体检'],
    }]);
  });

  test('这一通里答复过的不再推，和它不能同一通讲的还是不推；下一通重新算', async () => {
    const session = await open('900000111', from('PensionWeek'));
    expect(await recommended(session)).toEqual([['PensionWeek'], { TimeDepositRenewal: ['exclusive_group', '养老理财体验周'], SeniorDepositCare: ['not_alongside', '养老理财体验周'] }]);
    await submit(session, 'log_feedback', { campaign: 'PensionWeek', outcome: 'declined', decline_reason: 'risk_worry' });
    expect(await recommended(session)).toEqual([['TimeDepositRenewal'], { SeniorDepositCare: ['not_alongside', '养老理财体验周'] }]);
    expect(await recommended(await open('900000111', from('TimeDepositRenewal')))).toEqual([['TimeDepositRenewal', 'SeniorDepositCare'], {}]);
  });
});

// 这里的模型一句也不会说，开场都是程序拼的
test('开场说的是打电话的那位客户经理。约好今天的、日子已经过了的，说法不同', async () => {
  const [customer, campaign] = ['900000131', 'IdleCashToWealth'];
  const opening = async (session: string) => { const { text, fixed } = await ok<Reply>('POST', `${session}/messages`, {}); return [fixed, text.split('\n')[0]]; };
  const booking = await open(customer, from(campaign));
  expect(await opening(booking)).toEqual(['model_failed', '您好，我是您的客户经理林晓。您现在方便说话吗？']);
  const { customers: [theirs] } = await list('PensionWeek', '1002');
  const { body: { session_id: other } } = await openAs('1002', theirs!.customer_id, from('PensionWeek'));
  expect(await opening(`/api/sessions/${other}`)).toEqual(['model_failed', '您好，我是您的客户经理周宁。您现在方便说话吗？']);

  await submit(booking, 'schedule_contact', { date: '+0', campaign, reason: '到期前再说' });
  expect(await opening(await open(customer, { kind: 'outreach' }))).toEqual(['model_failed', '您好，我是您的客户经理林晓，上次和您约好今天再联系。您现在方便说话吗？']);
  await db.query('UPDATE appointment SET appointment_date = appointment_date - 3 WHERE customer_id = $1', [customer]);
  expect(await opening(await open(customer, { kind: 'outreach' }))).toEqual(['model_failed', '您好，我是您的客户经理林晓，上次和您约好了再联系。您现在方便说话吗？']);
  // 约好了没有写谈什么，电话次数又满了的，一个活动都没有
  await db.query('UPDATE appointment SET campaign = NULL WHERE customer_id = $1', [customer]);
  await db.query("INSERT INTO contact (customer_id, channel, contact_date, connected) SELECT $1, 'phone', $2, true FROM generate_series(1, 3)", [customer, AS_OF]);
  expect(await opening(await open(customer, { kind: 'outreach' }))).toEqual(['nothing_suitable', '您好，我是您的客户经理林晓，上次和您约好了再联系。您现在方便说话吗？']);
});

test('约好的每一位，年龄、活期合计和最近到期的那一笔，和手写 SQL 相同', async () => {
  await submit(await open('900000181'), 'schedule_contact', { date: '+0', reason: '问问大额存单' });
  const { appointments } = await home();
  const { rows } = await db.query<{ id: string }>(
    `SELECT c.customer_id AS id, ${ageNow} AS age, coalesce(${demand}, 0)::float8 AS demand, (SELECT to_json(m) FROM ${nearest} m) AS maturing FROM customer c WHERE c.customer_id = ANY ($2)`,
    [AS_OF, appointments.map((a) => a.customer_id)]);
  expect(appointments.map(({ customer_id: id, age, demand, maturing }) => ({ id, age, demand, maturing }))).toEqual(appointments.map((a) => rows.find((r) => r.id === a.customer_id)));
  expect(appointments.find((a) => a.customer_id === '900000181')).toMatchObject({ demand: 200_000, maturing: null });
  for (const has of [(a: Home['appointments'][number]) => a.demand > 0, (a: Home['appointments'][number]) => a.maturing !== null]) expect(appointments.some(has)).toBe(true);
});
