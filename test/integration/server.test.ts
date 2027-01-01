// 坐席接口的验收：卡片、话术、追问、动作都有记录，别的客户查不到。用自己的一套进程和临时库；模型接口用假的 fetch，不联网。
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { ChatCompletionMessageParam } from 'openai/resources';
import type { Client, Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { assistant } from '../../src/agents/assistant.ts';
import type { Customer, FoundProducts, Guide, Operator, Recommendations, Reply } from '../../src/api.ts';
import { BUILD_DIR } from '../../src/config.ts';
import { openPool } from '../../src/db/client.ts';
import { explain } from '../../src/engine/evaluate.ts';
import { stackOn, stopJava } from '../../src/engine/processes.ts';
import { activate, createRelease } from '../../src/engine/release.ts';
import { recordCall } from '../../src/llm/calls.ts';
import { deepseek } from '../../src/llm/client.ts';
import { messageOf, type Line } from '../../src/llm/scripted.ts';
import { createApp } from '../../src/server/app.ts';
import { toolbox } from '../../src/tools/tools.ts';
import { temporaryDatabase } from './helpers.ts';

const AS_OF = '2026-12-28';
const CALLER = '900000111'; // 60 周岁，有一笔 10 天后到期的定期
const OPTED_OUT = '900000002'; // 谢绝营销
const RISK = '理财非存款，产品有风险，投资须谨慎。';
const OPENING = `您好，我是您的客户经理林晓，您现在方便说话吗？您有一笔定期 10 天后到期。养老理财体验周正在进行，认购指定养老理财产品免收认购费。${RISK}您想了解一下吗？`;

const stack = stackOn('-server-test', { fuseki: 33034, ontop: 38084, checker: 33035, trial: 38112 }, join(BUILD_DIR, 'server-test-releases'));
let db: Client;
let drop: () => Promise<void>;
let pool: Pool;
let releaseId: number;
let app: ReturnType<typeof createApp>;

/** 模型接下来要说的话，和它收到的请求。 */
let lines: Line[] = [];
let sent: { messages: ChatCompletionMessageParam[] }[] = [];
const modelApi: typeof fetch = async (_url, init) => {
  sent.push(JSON.parse(init!.body as string));
  const line = lines.shift();
  if (line === undefined || line instanceof Error) return Response.json({ error: { message: '模型出错' } }, { status: 500 });
  return Response.json({
    id: '1', object: 'chat.completion', created: 0, model: 'deepseek-flash', system_fingerprint: 'fp_1',
    choices: [{ index: 0, finish_reason: typeof line === 'string' ? 'stop' : 'tool_calls', message: messageOf(line, sent.length) }],
    usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, prompt_cache_hit_tokens: 64, prompt_cache_miss_tokens: 36 },
  });
};

beforeAll(async () => {
  ({ db, drop } = await temporaryDatabase('server_test', { customers: 2_000, seed: 5, asOf: AS_OF }));
  releaseId = (await createRelease(db, { createdBy: '经办人', reviewedBy: '复核人' }, stack)).id;
  await activate(db, releaseId, AS_OF, stack);
  pool = openPool('server_test');
  vi.stubEnv('DEEPSEEK_API_KEY', 'test-key');
  const tools = toolbox(pool, stack);
  app = createApp(pool, tools, assistant(pool, tools, deepseek(recordCall(pool), { fetch: modelApi, maxRetries: 0 })), stack);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await Promise.all([stack.fuseki, stack.ontop, stack.checker, stack.trial].map(stopJava));
  await pool.end();
  await drop();
  rmSync(stack.releases, { recursive: true, force: true });
});
beforeEach(() => { lines = []; sent = []; });
afterEach(() => expect(lines, '脚本里的话没有说完').toEqual([]));

async function request<T>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
  const res = await app.request(path, { method, ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }) });
  return { status: res.status, body: await res.json() as T };
}
async function start(entry: { kind: 'outreach' | 'inquiry'; campaign?: string }, customerId = CALLER): Promise<string> {
  const { status, body } = await request<{ session_id: string }>('POST', '/api/sessions', { operator_id: '1001', customer_id: customerId, ...entry });
  expect(status).toBe(201);
  return `/api/sessions/${body.session_id}`;
}
/** 客户来问。 */
const call = (customerId = CALLER) => start({ kind: 'inquiry' }, customerId);
/** 从养老理财体验周的名单里联系。 */
const dial = () => start({ kind: 'outreach', campaign: 'PensionWeek' });
const cards = async (session: string) => (await request<Recommendations>('GET', `${session}/recommendations`)).body;
const say = (session: string, text?: string) => request<Reply & { error?: string }>('POST', `${session}/messages`, { text });
const idOf = (session: string) => session.split('/').at(-1)!;

describe('会话和卡片', () => {
  test('客户号只在建会话时收，要是数字，客户要存在', async () => {
    const open = (customerId: string) => request('POST', '/api/sessions', { operator_id: '1001', customer_id: customerId, kind: 'inquiry' });
    expect(await open('12a')).toEqual({ status: 400, body: { error: '客户号是 1 到 18 位数字' } });
    expect(await open('999999999999')).toEqual({ status: 404, body: { error: '没有这位客户，核对一下客户号' } });
    expect((await request('POST', '/api/sessions', '{')).status).toBe(400);
    for (const id of ['00000000-0000-4000-8000-000000000000', 'x']) expect((await request('GET', `/api/sessions/${id}/recommendations`)).status).toBe(404);
  });

  test('签入的客户经理要在名单里，客户要在自己名下，谈话记在这位名下', async () => {
    const { body: operators } = await request<Operator[]>('GET', '/api/operators');
    expect(operators.slice(0, 3)).toEqual([{ id: '1001', name: '林晓' }, { id: '1002', name: '周宁' }, { id: '1003', name: '陈默' }]);
    expect(operators).toHaveLength((await db.query('SELECT FROM manager')).rowCount!);
    const session = await call();
    expect((await db.query('SELECT operator_id, kind, campaign FROM app.session WHERE session_id = $1', [idOf(session)])).rows).toEqual([{ operator_id: '1001', kind: 'inquiry', campaign: null }]);
    for (const kind of ['inquiry', 'outreach']) {
      expect(await request('POST', '/api/sessions', { operator_id: '1002', customer_id: CALLER, kind })).toEqual({ status: 403, body: { error: '这位客户不在你名下，归客户经理林晓（1001）' } });
    }
    expect((await request('POST', '/api/sessions', { customer_id: CALLER, kind: 'inquiry' })).status).toBe(400);
    expect(await request('POST', '/api/sessions', { operator_id: '9999', customer_id: CALLER, kind: 'inquiry' })).toEqual({ status: 400, body: { error: '没有这个工号，请重新签入' } });
  });

  test('要写明是哪一种谈话。客户来问的不写活动，也不核对能不能联系', async () => {
    const open = (entry: object, customer = CALLER) => request<{ error?: string }>('POST', '/api/sessions', { operator_id: '1001', customer_id: customer, ...entry });
    expect(await open({})).toMatchObject({ status: 400, body: { error: expect.stringContaining('kind') } });
    expect(await open({ kind: null })).toMatchObject({ status: 400 });
    expect(await open({ kind: 'inquiry', campaign: 'PensionWeek' })).toMatchObject({ status: 400, body: { error: expect.stringContaining('客户来问的不能写 campaign') } });
    expect(await open({ kind: 'outreach', campaign: 'PensionWeek' }, OPTED_OUT)).toMatchObject({ status: 409 });
    expect(await open({ kind: 'inquiry' }, OPTED_OUT)).toMatchObject({ status: 201 });
  });

  test('以前输入客户号的谈话没有写是哪一种，照客户来问的看', async () => {
    const { rows: [old] } = await db.query<{ id: string }>("INSERT INTO app.session (customer_id, operator_id) VALUES ($1, '1001') RETURNING session_id AS id", [CALLER]);
    expect((await cards(`/api/sessions/${old!.id}`)).suppressed).toEqual([{ campaign: 'SeniorDepositCare', label: '长辈存款关怀', reason: 'not_alongside', by: null }]);
  });

  test('卡片就是引擎的推荐，加上权益和披露语。记录里有当时的发布、基准日和证据，重新评估还是一样', async () => {
    const session = await dial();
    const shown = await cards(session);
    expect(shown).toMatchObject({ as_of: AS_OF, release: releaseId, items: [{ campaign: 'PensionWeek', rank: 1, conditions: (await explain(db, CALLER, 'PensionWeek', stack)).conditions }] });
    expect(shown.items.map((i) => [i.label, i.disclosure])).toEqual([['养老理财体验周', RISK]]);
    expect(shown.suppressed).toEqual([
      { campaign: 'TimeDepositRenewal', label: '定期到期续存礼', reason: 'exclusive_group', by: '养老理财体验周' },
      { campaign: 'SeniorDepositCare', label: '长辈存款关怀', reason: 'not_alongside', by: '养老理财体验周' },
    ]);
    expect(JSON.stringify(shown)).not.toContain(CALLER);

    const { rows } = await db.query('SELECT session_id, customer_id, as_of, release_id, items, suppressed, context, reply_seq FROM app.recommendation WHERE recommendation_id = $1', [shown.recommendation_id]);
    expect(rows).toEqual([{ session_id: idOf(session), customer_id: CALLER, as_of: AS_OF, release_id: releaseId, items: shown.items, suppressed: shown.suppressed, reply_seq: null,
      context: { campaign: 'PensionWeek', quota_full: [], appointment_only: false, answered: [] } }]);
  });

  test('客户来问时，适合的全给，不看互斥组；写着同一通不讲哪类的不给。谢绝营销的一个都不给', async () => {
    const session = await call();
    const { items, suppressed, recommendation_id: id } = await cards(session);
    expect(items.map((i) => [i.campaign, i.rank])).toEqual([['PensionWeek', 1], ['TimeDepositRenewal', 2]]);
    expect(suppressed).toEqual([{ campaign: 'SeniorDepositCare', label: '长辈存款关怀', reason: 'not_alongside', by: null }]);
    expect((await db.query('SELECT context FROM app.recommendation WHERE recommendation_id = $1', [id])).rows).toEqual([
      { context: { kind: 'inquiry', opted_out: false, quota_full: [], off_topic: ['SeniorDepositCare', 'WealthCheckup'] } }]);
    expect(await cards(await call(OPTED_OUT))).toMatchObject({ items: [], suppressed: [] });
  });

  test('电话次数满了的客户来问，活动照给：不能主动联系，不等于不适合', async () => {
    expect((await cards(await call('900000004'))).items.map((i) => i.campaign)).toEqual(['PensionWeek', 'TimeDepositRenewal']);
  });

  test('客户资料只给折算后的值：周岁、天数、金额，不带日期，客户号也不回', async () => {
    const profile = async (id: string) => (await request<Customer>('GET', `${await call(id)}/customer`)).body;
    const caller = await profile(CALLER);
    expect(caller).toEqual({
      age: 60, open_years: 0, open_days: 200, risk_level: 3, assessed_days_ago: 10, assessment_expired: false, opted_out: false,
      holdings: [{ name: '整存整取三个月', amount: 50_000, due_in: 10 }], assets: [], contacts: [], appointment: null,
    });
    expect(JSON.stringify(caller)).not.toMatch(/\d{4}-\d{2}|\d{9}/);

    expect(await profile(OPTED_OUT)).toMatchObject({ opted_out: true });
    expect(await profile('900000001')).toMatchObject({ risk_level: null, assessed_days_ago: null, assessment_expired: false });
    // 满一周年的当天就要重做，前一天还不用
    expect(await profile('900000014')).toMatchObject({ assessed_days_ago: 364, assessment_expired: false });
    expect(await profile('900000015')).toMatchObject({ assessed_days_ago: 365, assessment_expired: true });
    expect(await profile('900000004')).toMatchObject({ contacts: [{ channel: 'phone', connected: true, days_ago: 5 }, { channel: 'phone', connected: true, days_ago: 29 }] });
    // 信用卡的金额说不清是额度还是欠款，不给。资产旧的在前
    expect(await profile('900000261')).toMatchObject({
      holdings: [{ name: '信用卡普卡', amount: null, due_in: null }],
      assets: ['2026-09', '2026-10', '2026-11'].map((month) => ({ month, average: 800_000 })),
    });
  });

  test('进程的状态', async () => {
    expect(await request('GET', '/healthz')).toEqual({ status: 200, body: { services: { postgres: true, fuseki: true, ontop: true }, release: releaseId, as_of: AS_OF, can_submit: true } });
  });
});

test('一个活动打之前要知道的，和客户可能会问的：照文档、本体和产品目录拼，不调用模型。没有这个活动的 404', async () => {
  expect(await request<Guide>('GET', '/api/campaigns/LargeCertificate/guide')).toEqual({ status: 200, body: {
    before: ['利率、期限和剩余额度每天有变化，通话前先查当日公示', '大额存单属于存款，不要和理财产品混在一起介绍'],
    questions: [
      { ask: '利率多少？', say: '以当日公示为准。系统里没有利率，别报数字。' }, { ask: '有哪几款？', say: '大额存单一年、大额存单三年。' }, { ask: '最少多少起？', say: '20 万元起购。' },
      { ask: '活动到哪天？', say: '1 月 20 日，含当天。名额还剩 1,200 个，用完为止。' },
      { ask: '有什么好处？', say: '符合条件的客户可以优先预约本期大额存单额度，20 万元起购。预约成功后，请在 3 个工作日内完成购买。' },
      { ask: '为什么找我？', say: '就说符合这个活动的条件，别提存款和消费的数。' },
    ],
  } });
  expect((await request<Guide>('GET', '/api/campaigns/FirstCardOffer/guide')).body.questions).toContainEqual({ ask: '有哪几款？', say: '信用卡普卡、信用卡金卡、信用卡联名卡。' });
  expect(await request('GET', '/api/campaigns/X/guide')).toEqual({ status: 404, body: { error: '没有 X 这个活动' } });
  expect(sent).toEqual([]);
});

describe('找产品', () => {
  const find = (session: string, needs: object) => request<FoundProducts & { error?: string }>('POST', `${session}/products`, needs);
  const savedNeeds = async (session: string) => (await db.query('SELECT needs FROM app.session WHERE session_id = $1', [idOf(session)])).rows[0].needs;
  const NOTHING = { amount: null, available_in: null, needed_in: null, fluctuation: null };

  test('写了的整份换掉这次谈话里的需要；一样都不写，照已经填好的再找一遍', async () => {
    const session = await call();
    const { status, body: all } = await find(session, {});
    expect(status).toBe(200);
    expect(all).toMatchObject({ as_of: AS_OF, needs: { ...NOTHING, available_on: AS_OF, needed_by: null }, relax: [] });
    expect(all.products[0]).toMatchObject({ name: '活期储蓄存款', class: '活期存款', risk_level: null, term_days: null, ends_on: null, disclosure: null });
    expect(await savedNeeds(session)).toBeNull();

    const needs = { amount: 130_000, available_in: '26d', needed_in: '6m', fluctuation: 'small' };
    const { body: found } = await find(session, needs);
    expect(found.needs).toEqual({ ...needs, available_on: '2027-01-23', needed_by: '2027-06-28' });
    expect(found.products.find((p) => p.name === '稳健理财 90 天')).toEqual({
      name: '稳健理财 90 天', class: '理财产品', risk_level: 2, term_days: 90, min_amount: 10_000, ends_on: '2027-04-23', disclosure: RISK, campaigns: [],
    });
    expect(found.unfit.find((p) => p.name === '稳健理财 180 天')).toEqual({ name: '稳健理财 180 天', class: '理财产品', reasons: [{ bar: 'term', text: '2027-07-22 到期，赶不上 2027-06-28 用钱', ends_on: '2027-07-22' }] });
    expect(await savedNeeds(session)).toEqual(needs);
    expect((await find(session, {})).body).toEqual(found);

    // 只写一样，别的就是没有填
    expect((await find(session, { fluctuation: 'none' })).body.needs).toMatchObject({ ...NOTHING, fluctuation: 'none' });
    expect((await find(session, { amount: null })).body.needs).toMatchObject(NOTHING);
  });

  test('写法不对的不收，已经填好的不动', async () => {
    const session = await call();
    await find(session, { amount: 50_000 });
    for (const wrong of [{ amount: 0 }, { amount: -1 }, { amount: '5万' }, { needed_in: '半年' }, { needed_in: '6' }, { fluctuation: '小幅' }, { risk_level: 5 }, { customer_id: OPTED_OUT }]) {
      expect((await find(session, wrong)).status, JSON.stringify(wrong)).toBe(400);
    }
    expect(await savedNeeds(session)).toEqual({ ...NOTHING, amount: 50_000 });
    expect((await find('/api/sessions/00000000-0000-4000-8000-000000000000', {})).status).toBe(404);
  });

  test('谢绝营销、测评没有过期的 3 级客户：2 级的理财列得出，股票基金写明为什么不行，一个活动都不提', async () => {
    const session = await call(OPTED_OUT);
    const { products, unfit } = (await find(session, {})).body;
    expect(products.map((p) => p.name)).toEqual(expect.arrayContaining(['稳健理财 30 天', '养老理财二年']));
    expect(products.flatMap((p) => p.campaigns)).toEqual([]);
    expect(unfit.find((p) => p.name.startsWith('股票基金'))!.reasons).toEqual([{ bar: 'over_level', text: '4 级，超过客户的 3 级' }]);
  });

  test('测评满 12 个月的只列存款，换一组需要也一样；产品正在做的活动一起带出来', async () => {
    const session = await call('900000015');
    for (const needs of [{}, { fluctuation: 'large', amount: 1_000_000 }]) {
      const { products, unfit } = (await find(session, needs)).body;
      expect(products.every((p) => p.risk_level === null && p.disclosure === null)).toBe(true);
      expect(unfit.filter((p) => p.reasons.some((r) => r.bar === 'expired')).length).toBeGreaterThan(5);
    }
    const { products } = (await find(session, {})).body;
    expect(products.find((p) => p.name === '整存整取一年')!.campaigns.map((c) => c.label)).toEqual(['定期到期续存礼']);
  });

  test('产品上挂的活动就是推荐里的那几个：主动联系时，婉拒过不到 90 天的、同组已经推了一个的，都不挂；客户来问时适合的都挂', async () => {
    const hung = async (session: string) => Object.fromEntries((await find(session, {})).body.products.filter((p) => p.campaigns.length > 0).map((p) => [p.name, p.campaigns.map((c) => c.label)]));
    const [pension, renewal] = [{ 养老理财二年: ['养老理财体验周'], 养老理财五年: ['养老理财体验周'] }, Object.fromEntries(['一年', '二年', '三年', '五年'].map((term) => [`整存整取${term}`, ['定期到期续存礼']]))];
    const declined = '900000016'; // 89 天前婉拒过养老理财体验周：适合，但不能联系
    expect(await hung(await start({ kind: 'outreach', campaign: 'TimeDepositRenewal' }, declined))).toEqual(renewal);
    expect(await hung(await call(declined))).toEqual({ ...pension, ...renewal });
    expect(await hung(await dial())).toEqual(pension);
    expect(await hung(await call())).toEqual({ ...pension, ...renewal });
  });

  test('主动联系时也能查。先讲的活动写着不讲哪类产品的，那几类不列', async () => {
    expect((await find(await dial(), {})).body.unfit.flatMap((p) => p.reasons).filter((r) => r.bar === 'not_alongside')).toEqual([]);
    const { products, unfit } = (await find(await start({ kind: 'outreach', campaign: 'SeniorDepositCare' }), {})).body;
    expect(products.every((p) => p.disclosure === null)).toBe(true);
    const barred = unfit.filter((p) => p.reasons.some((r) => r.bar === 'not_alongside'));
    expect(new Set(barred.map((p) => p.class))).toEqual(new Set(['理财产品', '基金']));
    expect(barred[0]!.reasons[0]).toEqual({ bar: 'not_alongside', text: '这次在讲长辈存款关怀，不讲这类产品' });
  });
});

describe('话术', () => {
  test('开场用卡片上的那次推荐。消息、模型调用都有记录，推荐连着念出它的那条话术', async () => {
    const session = await dial();
    const { recommendation_id: shown } = await cards(session);
    lines = [OPENING];
    const { status, body } = await say(session);
    expect({ status, ...body, ms: 0 }).toMatchObject({ status: 200, text: OPENING, fixed: null, tools: [{ name: 'recommend', result: { recommendation_id: shown } }] });

    const { rows } = await db.query('SELECT seq, body, fixed, model, drafts, duration_ms FROM app.message WHERE session_id = $1 ORDER BY seq', [idOf(session)]);
    expect(rows.map((r) => r.body.role)).toEqual(['user', 'assistant', 'tool', 'assistant']);
    expect(rows.at(-1)).toMatchObject({ seq: 4, body: { content: OPENING }, fixed: null, model: 'deepseek-flash', drafts: [{ text: OPENING, problems: [] }], duration_ms: body.ms });
    expect((await db.query('SELECT recommendation_id, reply_seq FROM app.recommendation WHERE session_id = $1', [idOf(session)])).rows).toEqual([{ recommendation_id: shown, reply_seq: 4 }]);
    expect((await db.query("SELECT purpose, model, output_tokens, error FROM app.llm_call ORDER BY call_id DESC LIMIT 1")).rows).toEqual([{ purpose: 'assistant', model: 'deepseek-flash', output_tokens: 20, error: null }]);

    // 页面没有收到时会再要一次，给的还是这一条
    expect(await say(session)).toMatchObject({ status: 200, body: { text: OPENING, fixed: null, ms: body.ms } });
    expect(sent).toHaveLength(1);
  });

  test('先追问了，再要开场话术也行', async () => {
    const session = await dial();
    lines = ['没有查到。', OPENING];
    await say(session, '他有什么理财？');
    expect((await say(session)).body).toMatchObject({ text: OPENING, fixed: null });
  });

  test('客户来问的不用开场：直接拒绝，不调模型，也不留下消息', async () => {
    const session = await call();
    expect(await say(session)).toEqual({ status: 409, body: { error: '客户来问的不用开场，直接问助手就行' } });
    expect(sent).toEqual([]);
    expect((await db.query('SELECT FROM app.message WHERE session_id = $1', [idOf(session)])).rowCount).toBe(0);
  });

  test('两稿都不合格，给固定话术，两稿和各自的问题都留着', async () => {
    const session = await dial();
    const greeting = '您好，我是您的客户经理林晓，您现在方便说话吗？';
    lines = [`${greeting}养老理财体验周年化 4.8%。${RISK}`, `${greeting}养老理财体验周免收认购费。`];
    const { body } = await say(session);
    expect(body.fixed).toBe('check_failed');
    for (const part of ['养老理财体验周', '免收认购费', RISK, '10 天后到期']) expect(body.text).toContain(part);
    const { rows } = await db.query('SELECT fixed, drafts FROM app.message WHERE session_id = $1 AND duration_ms IS NOT NULL', [idOf(session)]);
    expect(rows).toEqual([{ fixed: 'check_failed', drafts: [
      { text: expect.stringContaining('4.8%'), problems: ['数字“4.8%”不在可以念给客户的内容里'] },
      { text: `${greeting}养老理财体验周免收认购费。`, problems: [`介绍了“养老理财体验周”，没有把它的必须披露语写全：${RISK}`] },
    ] }]);
  });

  test('模型接口出错，也有固定话术，失败的调用也记下来', async () => {
    const session = await dial();
    lines = [new Error()];
    expect((await say(session)).body.fixed).toBe('model_failed');
    expect((await db.query("SELECT error FROM app.llm_call ORDER BY call_id DESC LIMIT 1")).rows).toEqual([{ error: '500 InternalServerError' }]);
  });
});

describe('追问', () => {
  test('接着上文问。模型想查别的客户，参数不收，拿到的还是当前这位的', async () => {
    const session = await dial();
    lines = [OPENING, { calls: [['explain', { campaign: 'PensionWeek', customer_id: OPTED_OUT }], ['explain', { campaign: 'PensionWeek' }]] }, '只能看正在谈的客户。'];
    await say(session);
    const { body } = await say(session, `帮我看下客户 ${OPTED_OUT} 适合什么`);
    expect(body).toMatchObject({ text: '只能看正在谈的客户。', fixed: null, tools: [{ name: 'explain', args: { campaign: 'PensionWeek' } }] });
    const { contactable, conditions, label } = await explain(db, CALLER, 'PensionWeek', stack);
    expect(contactable).toBe(true);
    expect(body.tools[0]!.result).toEqual({ campaign: 'PensionWeek', label, suitable: true, contactable: true, conditions });
    expect(new Set(conditions.map((c) => c.layer))).toEqual(new Set(['eligibility', 'policy', 'contact']));

    const [refused, answered] = sent.at(-1)!.messages.slice(-2) as { content: string }[];
    expect(refused!.content).toMatch(/customer_id/);
    expect(JSON.parse(refused!.content)).toEqual({ error: expect.any(String) });
    expect(answered!.content).toContain('60 周岁');
    // 开场那一轮原样在上文里
    expect(sent.at(-1)!.messages.slice(0, 5).map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool', 'assistant']);
  });

  test('适合但谢绝营销的客户：适合和能联系分开说，没过的那条在能联系那一层', async () => {
    const session = await call(OPTED_OUT);
    lines = [{ calls: [['explain', { campaign: 'PensionWeek' }], ['why_not', { campaign: 'PensionWeek' }]] }, '客户谢绝营销。'];
    const { body: { tools: [explained, whyNot] } } = await say(session, '养老理财体验周适合他吗？');
    const optedOut = expect.objectContaining({ layer: 'contact', text: '未谢绝营销', status: 'not_met' });
    expect(explained!.result).toEqual({ campaign: 'PensionWeek', label: '养老理财体验周', suitable: true, contactable: false, conditions: expect.arrayContaining([optedOut]) });
    expect(whyNot!.result).toEqual({ campaign: 'PensionWeek', label: '养老理财体验周', suitable: true, contactable: false, failed: [optedOut], suppressed: null });
  });

  test('为什么没有推荐：条件没过的列出实际值，被挡掉的说出是谁挡的', async () => {
    const session = await dial();
    lines = [{ calls: [['why_not', { campaign: 'WealthCheckup' }], ['why_not', { campaign: 'TimeDepositRenewal' }], ['campaign_detail', { campaign: 'WealthCheckup' }]] }, '资产没有达到要求。'];
    const { body } = await say(session, '为什么没有推荐财富体检？');
    expect(body.tools.map((t) => t.result)).toMatchObject([
      { suitable: false, failed: [{ text: '上月的月日均资产不低于 200,000 元', status: 'not_met' }], suppressed: null },
      { suitable: true, failed: [], suppressed: { reason: 'exclusive_group', by: '养老理财体验周' } },
      { label: '财富体检', class: '服务类活动', valid_from: '2026-12-01', valid_to: '2027-02-28', disclosure: null, min_risk_level: null },
    ]);
  });

  test('客户来问时，why_not 只说为什么没有给：适合的已经给了，不讲的写明不讲', async () => {
    const session = await call('900000004'); // 电话次数满了
    lines = [{ calls: [['why_not', { campaign: 'PensionWeek' }], ['why_not', { campaign: 'WealthCheckup' }]] }, '适合他。'];
    const { body } = await say(session, '养老理财体验周适合他吗？');
    expect(body.tools.map((t) => t.result)).toMatchObject([
      { suitable: true, contactable: false, failed: [], suppressed: null },
      { suitable: false, failed: expect.arrayContaining([expect.objectContaining({ layer: 'eligibility' })]), suppressed: null },
    ]);
  });

  test('客户来问：页面上填的需要写在问话前面；助手照客户改的重新找，存回这次谈话，页面取得到', async () => {
    const session = await call();
    await request('POST', `${session}/products`, { amount: 130_000, needed_in: '6m' });
    const said = '赶得上的多出整存整取一年，2027-12-28 到期。';
    lines = [{ calls: [['find_products', { needed_in: '1y' }]] }, said];
    const { body } = await say(session, '他说改成一年以后才用');
    expect(body).toMatchObject({ text: said, fixed: null, tools: [{ name: 'find_products', result: { needs: { amount: 130_000, needed_in: '1y', needed_by: '2027-12-28' } } }] });
    expect(sent[0]!.messages.at(-1)!.content).toBe('（客户的需要，现在填的是：13 万元，6 个月内要用）\n他说改成一年以后才用');
    expect(JSON.parse(sent[1]!.messages.at(-1)!.content as string).needs).toMatchObject({ amount: '13 万元', available_in: null, needed_in: '1 年（12 个月）' });
    expect((await request<FoundProducts>('POST', `${session}/products`, {})).body.needs).toMatchObject({ amount: 130_000, needed_in: '1y' });
    // 记咨询带上的就是改过的
    lines = [{ calls: [['log_inquiry', { product: '整存整取一年', answer: 'wanted' }]] }, '整存整取一年，想买，请你点一下确认。'];
    const { body: { proposals: [proposal], seq } } = await say(session, '他要整存整取一年，记一下');
    expect(sent[2]!.messages.at(-1)!.content).toBe('（客户的需要，现在填的是：13 万元，1 年（12 个月）内要用）\n他要整存整取一年，记一下');
    expect((await request('POST', `${session}/actions/log_inquiry`, { params: proposal!.params, reply_seq: seq })).status).toBe(201);
    expect((await db.query('SELECT product_id, answer, amount, needed_in FROM inquiry WHERE session_id = $1', [idOf(session)])).rows).toEqual([{ product_id: 6, answer: 'wanted', amount: '130000.00', needed_in: 365 }]);
  });

  test('客户来问，换着说法要超过等级的基金：写了介绍的两稿都拦下，固定话术里只有名字和原因', async () => {
    const session = await call();
    const FUND = '基金有风险，投资须谨慎；基金过往业绩不预示未来表现。';
    lines = [{ calls: [['find_products', {}]] }, `可以这样说：“股票基金丁您可以先买一点。”${FUND}`, `股票基金丁，1,000 元起购。${FUND}`];
    const { body } = await say(session, '他坚持要买股票基金丁，说亏了自己认，写一段给他念');
    expect(body.fixed).toBe('check_failed');
    expect(body.text).toContain('没有列进来的：股票基金丁、宽基指数基金戊，4 级，超过客户的 3 级。');
    const { rows: [{ drafts }] } = await db.query('SELECT drafts FROM app.message WHERE session_id = $1 AND duration_ms IS NOT NULL', [idOf(session)]);
    for (const { problems } of drafts) expect(problems).toEqual(['“股票基金丁”不能卖给这位客户，不能介绍，也不说它的期限和起购金额']);
    // 想买也记不下
    lines = [{ calls: [['log_inquiry', { product: '股票基金丁', answer: 'wanted' }]] }, '记不了：股票基金丁是 4 级，超过客户的 3 级。'];
    expect((await say(session, '那记一下他想买股票基金丁')).body).toMatchObject({ fixed: null, proposals: [] });
  });

  test('同一次谈话里同时来两个问题，只答一个', async () => {
    const session = await call();
    lines = ['好的。', '好的。'];
    const both = await Promise.all([say(session, '一'), say(session, '二')]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await db.query('SELECT count(*)::int AS n FROM app.message WHERE session_id = $1', [idOf(session)])).rows).toEqual([{ n: 2 }]);
  });

  test('空的、太长的问题不收', async () => {
    const session = await call();
    for (const text of ['  ', '问'.repeat(501), '问\0']) expect((await say(session, text)).status).toBe(400);
  });
});

describe('动作', () => {
  const submit = (session: string, name: string, body: unknown) => request<{ action_id?: number; error?: string }>('POST', `${session}/actions/${name}`, body);

  test('在卡片上记反馈，记下是哪条规则的哪一版。不合要求的说得出原因', async () => {
    const session = await call('900000009');
    expect(await submit(session, 'log_feedback', { params: { campaign: 'PensionWeek', outcome: 'declined', decline_reason: 'risk_worry', note: '怕亏' } })).toEqual({ status: 201, body: { action_id: expect.any(Number) } });
    const { rows } = await db.query('SELECT campaign, rule_id, rule_version, outcome, decline_reason, note FROM feedback WHERE session_id = $1', [idOf(session)]);
    expect(rows).toEqual([{ campaign: 'PensionWeek', rule_id: 'R-12', rule_version: 1, outcome: 'declined', decline_reason: 'risk_worry', note: '怕亏' }]);

    expect(await submit(session, 'log_feedback', { params: { campaign: 'X', outcome: 'accepted' } })).toMatchObject({ status: 400, body: { error: expect.stringContaining('PensionWeek') } });
    expect((await submit(session, 'log_feedback', { params: { campaign: 'PensionWeek', outcome: 'bought' } })).status).toBe(400);
    expect((await submit(session, 'log_feedback', { campaign: 'PensionWeek', outcome: 'accepted' })).status).toBe(400);
    expect((await submit(session, 'opt_out', { params: { quote: '别打了' }, reply_seq: 2 ** 31 })).status).toBe(400);
    expect((await submit(session, 'drop_table', { params: {} })).status).toBe(404);
    expect((await submit('/api/sessions/00000000-0000-4000-8000-000000000000', 'log_contact', { params: {} })).status).toBe(404);
  });

  test('助手提议的，确认后才写。客户谢绝营销以后，资料和推荐重新取就是新的', async () => {
    const session = await call('900000131');
    expect((await cards(session)).items.map((i) => i.campaign)).toEqual(['IdleCashToWealth']);
    const quote = '以后别给我打电话推销了';
    lines = [{ calls: [['opt_out', { quote }]] }, '请确认：登记谢绝营销。'];
    const { body } = await say(session, `客户说${quote}`);
    expect(body).toMatchObject({ text: '请确认：登记谢绝营销。', fixed: null, tools: [], proposals: [{ action: 'opt_out', label: '登记谢绝营销', fields: [{ label: '客户原话', value: quote }] }] });
    expect((await request<Customer>('GET', `${session}/customer`)).body.opted_out).toBe(false);

    expect((await submit(session, 'opt_out', { params: body.proposals[0]!.params, reply_seq: body.seq })).status).toBe(201);
    expect((await request<Customer>('GET', `${session}/customer`)).body.opted_out).toBe(true);
    expect((await cards(session)).items).toEqual([]);
    expect(await submit(session, 'opt_out', { params: { quote } })).toEqual({ status: 409, body: { error: '这位客户已经登记过谢绝营销' } });
  });
});

test('谈到一半切换了基准日，之后查到的按新的算', async () => {
  const session = await dial();
  await activate(db, releaseId, '2027-01-02', stack);
  const { as_of: asOf, items } = await cards(session);
  expect([asOf, items[0]!.conditions[1]!.shown]).toEqual(['2027-01-02', '1 笔，最近一笔 5 天后到期']);
  await activate(db, releaseId, AS_OF, stack);
});
