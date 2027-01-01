// 动作：五个定义各自改了什么、推荐跟着怎么变；不该提交的一行都不写；助手只提议，坐席确认后才写。用自己的一套进程和临时库。
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Client, Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { compileActions } from '../../src/actions/compile.ts';
import { described, rehearse } from '../../src/actions/submit.ts';
import { assistant } from '../../src/agents/assistant.ts';
import { BUILD_DIR, DATA_NS, NS } from '../../src/config.ts';
import { openPool } from '../../src/db/client.ts';
import { runBatch } from '../../src/engine/batch.ts';
import { explain } from '../../src/engine/evaluate.ts';
import { runningPid, stackOn, stopJava } from '../../src/engine/processes.ts';
import { activate, activeRun, createRelease } from '../../src/engine/release.ts';
import { scripted } from '../../src/llm/scripted.ts';
import { recommend } from '../../src/outreach/standing.ts';
import { Rejected } from '../../src/rejected.ts';
import { loadSemantics } from '../../src/semantic/semantics.ts';
import { openSession, type Session } from '../../src/session.ts';
import { select } from '../../src/sparql.ts';
import { toolbox, type Toolbox } from '../../src/tools/tools.ts';
import { readTree } from '../fixtures.ts';
import { temporaryDatabase } from './helpers.ts';

const AS_OF = '2026-12-28';
const stack = stackOn('-actions-test', { fuseki: 33047, ontop: 38093, checker: 33048, trial: 38115 }, join(BUILD_DIR, 'actions-test-releases'));
let db: Client;
let drop: () => Promise<void>;
let pool: Pool;
let tools: Toolbox;
let releaseId: number;

beforeAll(async () => {
  ({ db, drop } = await temporaryDatabase('actions_test', { customers: 100, seed: 5, asOf: AS_OF }));
  releaseId = (await createRelease(db, { createdBy: '经办人', reviewedBy: '复核人' }, stack)).id;
  await activate(db, releaseId, AS_OF, stack);
  pool = openPool('actions_test');
  tools = toolbox(pool, stack);
});
afterAll(async () => {
  await Promise.all([stack.fuseki, stack.ontop, stack.checker, stack.trial].map(stopJava));
  await pool.end();
  await drop();
  rmSync(stack.releases, { recursive: true, force: true });
});

const call = (customerId: string) => openSession(pool, customerId, '1001', { kind: 'inquiry' });
/** 从活动的名单打过去的。登记联系只在这里用。 */
const outreach = (customerId: string, campaign: string) => openSession(pool, customerId, '1001', { kind: 'outreach', campaign }, stack);
const recommended = async (customerId: string) => (await recommend(db, customerId, 3, stack)).items.map((i) => i.campaign);
const logged = async (session: Session) => (await db.query(
  `SELECT operator_id, l.action, params, edits, release_id, as_of, reply_seq FROM app.action_log l JOIN app.session USING (session_id) WHERE session_id = $1 ORDER BY action_id`, [session.id])).rows;
/** 业务数据和动作记录一共有几行，谢绝营销的有几位。被拒绝的提交前后应当一样。 */
const footprint = async () => (await db.query(`SELECT (SELECT count(*) FROM contact) AS contacts, (SELECT count(*) FROM feedback) AS feedbacks, (SELECT count(*) FROM inquiry) AS inquiries,
  (SELECT count(*) FROM app.action_log) AS logged, (SELECT count(*) FROM customer WHERE marketing_opt_out) AS opted_out`)).rows[0];

describe('提交', () => {
  test('登记谢绝营销：推荐马上清空，引擎不用重启；谁在哪通来电里把什么改成了什么，都查得到', async () => {
    const [customer, engine] = ['900000111', runningPid(stack.ontop)];
    expect(await recommended(customer)).toEqual(['PensionWeek']); // 长辈存款关怀不和理财类同一通讲
    const session = await call(customer);
    await tools.submit(session, 'opt_out', { quote: '以后别再给我推销了' });

    expect(await recommended(customer)).toEqual([]);
    expect((await explain(db, customer, 'PensionWeek', stack)).conditions.filter((c) => c.status !== 'met').map((c) => c.source)).toEqual(['rules/policies/campaign.yaml 所有活动的联系限制']);
    expect(runningPid(stack.ontop)).toBe(engine);
    expect(await logged(session)).toEqual([{
      operator_id: '1001', action: 'opt_out', params: { quote: '以后别再给我推销了' }, release_id: releaseId, as_of: AS_OF, reply_seq: null,
      edits: [{ class: 'Customer', table: 'customer', id: customer, created: false, set: { marketingOptOut: { column: 'marketing_opt_out', from: false, to: true } } }],
    }]);
  });

  test('登记联系：接通的频控马上数得到，没接通的不算。一次谈话只能登记一次，下一次可以', async () => {
    const customer = '900000003'; // 近 30 天已经有 1 次电话，满 2 次就不再推理财类
    const calls = async () => (await explain(db, customer, 'PensionWeek', stack)).conditions.find((c) => c.text.includes('电话'))!;
    expect(await calls()).toMatchObject({ status: 'met', shown: expect.stringMatching(/^1 次/) });
    await tools.submit(await outreach(customer, 'PensionWeek'), 'log_contact', { connected: false });
    expect(await calls()).toMatchObject({ status: 'met', shown: expect.stringMatching(/^1 次/) });
    const session = await outreach(customer, 'PensionWeek');
    await tools.submit(session, 'log_contact', { connected: true });
    expect(await calls()).toMatchObject({ status: 'not_met', shown: expect.stringMatching(/^2 次/) });
    expect(await recommended(customer)).toEqual(['TimeDepositRenewal']);

    const [{ edits }] = await logged(session);
    const { rows } = await db.query('SELECT * FROM contact WHERE contact_id = $1', [edits[0].id]);
    expect(rows).toEqual([{ contact_id: expect.stringMatching(/^1\d{12}$/), customer_id: customer, channel: 'phone', contact_date: AS_OF, connected: true }]);
    expect(edits).toEqual([{
      class: 'Contact', table: 'contact', id: rows[0].contact_id, created: true,
      set: {
        contactOf: { column: 'customer_id', from: null, to: customer }, channel: { column: 'channel', from: null, to: 'phone' },
        contactDate: { column: 'contact_date', from: null, to: AS_OF }, connected: { column: 'connected', from: null, to: true },
      },
    }]);

    await expect(tools.submit(session, 'log_contact', { connected: true })).rejects.toEqual(new Rejected(409, '这次谈话已经登记过联系'));
    await tools.submit(await outreach(customer, 'TimeDepositRenewal'), 'log_contact', { connected: true });
    expect(await calls()).toMatchObject({ shown: expect.stringMatching(/^3 次/) });
  });

  test('记反馈：存下是哪条口径的哪一版、婉拒是为什么，推理引擎查得到这一条', async () => {
    const session = await call('900000121');
    await tools.submit(session, 'log_feedback', { campaign: 'PayrollTimeDeposit', outcome: 'declined', decline_reason: 'low_return', note: ' 嫌利率低 ' });
    const { rows } = await db.query('SELECT * FROM feedback WHERE session_id = $1', [session.id]);
    expect(rows).toEqual([{
      feedback_id: expect.any(Number), customer_id: '900000121', session_id: session.id, campaign: 'PayrollTimeDeposit', rule_id: 'R-21', rule_version: 1,
      outcome: 'declined', note: '嫌利率低', feedback_date: AS_OF, created_at: expect.any(Date), decline_reason: 'low_return',
    }]);
    const seen = await select(stack.ontop.endpoint, `SELECT * WHERE { ?f a :Feedback ; :feedbackOf <${DATA_NS}customer/900000121> ; :aboutCampaign ?campaign ; :outcome ?outcome ; :declineReason ?reason ; :note ?note ;
      :feedbackDate ?date ; :inCall ?call ; :ruleId ?rule ; :ruleVersion ?version }`);
    expect(seen).toEqual([{
      f: `${DATA_NS}feedback/${rows[0].feedback_id}`, campaign: `${NS}PayrollTimeDeposit`, outcome: 'declined', reason: 'low_return', note: '嫌利率低', date: AS_OF, call: session.id, rule: 'R-21', version: '1',
    }]);
  });

  test('婉拒了的活动不再推，别的照推；客户改成约时间，又能推了。没有提到的不改变前一条', async () => {
    const customer = '900000011'; // 养老理财体验周和定期到期续存礼同组，前一个优先
    expect(await recommended(customer)).toEqual(['PensionWeek']);
    const answer = async (outcome: string) => tools.submit(await call(customer), 'log_feedback', { campaign: 'PensionWeek', outcome });
    await answer('declined');
    expect(await recommended(customer)).toEqual(['TimeDepositRenewal']);
    await answer('not_mentioned');
    expect(await recommended(customer)).toEqual(['TimeDepositRenewal']);
    await tools.submit(await call(customer), 'schedule_contact', { date: '+12', reason: '到期前再说', campaign: 'PensionWeek' });
    expect(await recommended(customer)).toEqual(['PensionWeek']);
  });

  test('约下次联系：记下算好的日子、几点、从哪种谈话约的；选了活动的多记一条反馈，推理引擎都查得到', async () => {
    const [customer, session] = ['900000192', await call('900000192')];
    const written = async () => (await db.query(
      `SELECT (SELECT jsonb_agg(jsonb_build_array(appointment_date, appointment_time, campaign, reason, kind) ORDER BY appointment_id) FROM appointment WHERE session_id = $1) AS booked,
              (SELECT jsonb_agg(jsonb_build_array(campaign, outcome, rule_id, feedback_date)) FROM feedback WHERE session_id = $1) AS answered`, [session.id])).rows[0];
    await tools.submit(session, 'schedule_contact', { date: '+0', reason: '要看说明书' });
    expect(await written()).toEqual({ booked: [[AS_OF, null, null, '要看说明书', 'inquiry']], answered: null });
    await tools.submit(session, 'schedule_contact', { date: '+14', time: '09:30', campaign: 'TimeDepositRenewal', reason: '跟家里商量' });
    expect(await written()).toEqual({
      booked: [[AS_OF, null, null, '要看说明书', 'inquiry'], ['2027-01-11', '09:30:00', 'TimeDepositRenewal', '跟家里商量', 'inquiry']],
      answered: [['TimeDepositRenewal', 'callback', 'R-20', AS_OF]],
    });
    expect((await logged(session)).map((l) => [l.params, l.edits.map((e: { class: string }) => e.class)])).toEqual([
      [{ date: AS_OF, reason: '要看说明书' }, ['Appointment']],
      [{ date: '2027-01-11', time: '09:30', campaign: 'TimeDepositRenewal', reason: '跟家里商量' }, ['Appointment', 'Feedback']],
    ]);
    expect(await select(stack.ontop.endpoint, `SELECT ?date ?time ?campaign ?reason ?kind ?call WHERE { ?a a :Appointment ; :appointmentOf <${DATA_NS}customer/${customer}> ;
      :appointmentDate ?date ; :appointmentTime ?time ; :appointmentAbout ?campaign ; :appointmentReason ?reason ; :appointmentKind ?kind ; :bookedIn ?call }`)).toEqual([
      { date: '2027-01-11', time: '09:30:00', campaign: `${NS}TimeDepositRenewal`, reason: '跟家里商量', kind: 'inquiry', call: session.id },
    ]);
  });

  test('记咨询：三样需要从会话里取，多久要用换成天数；产品填名字，存的是编号。改了主意再记一条，推理引擎都查得到', async () => {
    const [customer, session] = ['900000181', await call('900000181')];
    const written = async () => (await db.query(`SELECT customer_id, amount, needed_in, fluctuation, product_name, answer FROM inquiry LEFT JOIN product USING (product_id) WHERE session_id = $1 ORDER BY inquiry_id`, [session.id])).rows;
    await tools.submit(session, 'log_inquiry', { answer: 'thinking' });
    await tools.products(session, { amount: 130_000, available_in: '26d', needed_in: '6m', fluctuation: 'small' });
    await tools.submit(session, 'log_inquiry', { product: '稳健理财 90 天', answer: 'wanted' });
    await tools.submit(session, 'log_inquiry', { product: '稳健理财 90 天', answer: 'callback' });
    const needs = { customer_id: customer, amount: '130000.00', needed_in: 182, fluctuation: 'small', product_name: '稳健理财 90 天' }; // 2026-12-28 往后整六个月
    expect(await written()).toEqual([
      { customer_id: customer, amount: null, needed_in: null, fluctuation: null, product_name: null, answer: 'thinking' }, { ...needs, answer: 'wanted' }, { ...needs, answer: 'callback' },
    ]);

    const entries = await logged(session);
    const { rows: [product] } = await db.query<{ id: number }>("SELECT product_id AS id FROM product WHERE product_name = '稳健理财 90 天'");
    expect(entries[1]).toMatchObject({
      action: 'log_inquiry', params: { product: '稳健理财 90 天', answer: 'wanted' },
      edits: [{ class: 'Inquiry', table: 'inquiry', created: true, set: {
        inquiryOf: { column: 'customer_id', to: customer }, inquiryAmount: { column: 'amount', to: 130_000 }, neededInDays: { column: 'needed_in', to: 182 }, fluctuation: { column: 'fluctuation', to: 'small' },
        inquiryAbout: { column: 'product_id', to: product!.id }, inquiryAnswer: { column: 'answer', to: 'wanted' }, inquiredIn: { column: 'session_id', to: session.id },
      } }],
    });
    // pnpm action:log 照这样写
    expect(described(entries[1], await activeRun(db, stack))).toEqual({ label: '记咨询', fields: [{ label: '产品', value: '稳健理财 90 天' }, { label: '咨询的答复', value: '想买' }] });

    const seen = await select(stack.ontop.endpoint, `SELECT ?answer ?name WHERE { ?i a :Inquiry ; :inquiryOf <${DATA_NS}customer/${customer}> ; :inquiryAnswer ?answer ; :inquiryAbout ?p ; :inquiredIn "${session.id}" ; :neededInDays 182 .
      ?p a :WealthProduct ; :productName ?name } ORDER BY ?answer`);
    expect(seen).toEqual(['callback', 'wanted'].map((answer) => ({ answer, name: '稳健理财 90 天' })));
  });

  test('记想买的，产品要能卖给这位客户，不能的写明原因。再想想的不核对，没有说哪一款的也不核对', async () => {
    const [customer, session] = ['900000182', await call('900000182')]; // 50 周岁，3 级，10 天前测评的
    const refusal = (product: string, answer = 'wanted') => tools.submit(session, 'log_inquiry', { product, answer }).then(() => null, (e: Rejected) => [e.status, e.message]);
    expect(await refusal('股票基金丁')).toEqual([409, '这款产品不能卖给这位客户：4 级，超过客户的 3 级']);
    expect(await refusal('零存整取五年')).toEqual([409, '这款产品不能卖给这位客户：已经停售']);
    expect(await refusal('稳健基金')).toEqual([400, expect.stringContaining('养老目标基金己')]); // 没有这一款，说得出有哪几款
    expect(await refusal('信用卡金卡')).toEqual([400, expect.not.stringContaining('信用卡')]);
    // 只是不合这次的需要，还是能买
    await tools.products(session, { amount: 5_000, needed_in: '1m' });
    expect(await refusal('固收增强一年')).toBeNull();
    await db.query("UPDATE customer SET assessment_date = '2025-12-28' WHERE customer_id = $1", [customer]);
    expect(await refusal('稳健理财 30 天')).toEqual([409, '这款产品不能卖给这位客户：客户的风险测评满 12 个月了，要重做']);
    expect([await refusal('整存整取一年'), await refusal('稳健理财 30 天', 'thinking')]).toEqual([null, null]);
    await tools.submit(session, 'log_inquiry', { answer: 'wanted' });
    expect((await logged(session)).map((l) => l.params)).toEqual([
      { product: '固收增强一年', answer: 'wanted' }, { product: '整存整取一年', answer: 'wanted' }, { product: '稳健理财 30 天', answer: 'thinking' }, { answer: 'wanted' },
    ]);
    await db.query("UPDATE customer SET assessment_date = '2026-12-18' WHERE customer_id = $1", [customer]);
  });

  test('批量圈客照改过的数据算，和上次不同时说得出中间提交过几个动作', async () => {
    const customer = '900000131';
    const matched = async () => (await db.query('SELECT FROM app.match WHERE customer_id = $1', [customer])).rowCount;
    const before = await runBatch(db, stack);
    expect(await matched()).toBeGreaterThan(0);
    await tools.submit(await call(customer), 'opt_out', { quote: '别打了' });
    const after = await runBatch(db, stack);
    expect(await matched()).toBe(0);
    expect(after.previous).toEqual({ checksum: before.checksum, actionsSince: 1 });
    expect(after.checksum).not.toBe(before.checksum);
  });

  test('批量还在跑的时候提交的动作也算在中间，那次圈的可能是改之前的', async () => {
    const { runId } = await runBatch(db, stack);
    const id = await tools.submit(await outreach('900000161', 'FundAutoInvest'), 'log_contact', { connected: true });
    await db.query(
      `UPDATE app.action_log SET created_at = started_at + (finished_at - started_at) / 2 FROM app.batch_run WHERE action_id = $1 AND run_id = $2`, [id, runId]);
    expect((await runBatch(db, stack)).previous).toMatchObject({ actionsSince: 1 });
  });
});

describe('存发布之前，每个动作照着写一遍再撤销', () => {
  test.each([
    ['记录没有自动编号', 'log_contact', 'create: Contact\n    set: {contactOf: $customer, channel: phone, contactDate: $today, connected: $connected}',
      'create: Transaction\n    set: {transactionOf: $customer, txnAmount: 1, txnDate: $today, kind: transfer}', /txn_id/],
    ['会话号填了口径编号', 'log_feedback', 'inCall: $call', 'inCall: $campaign.rule', /uuid/],
    ['咨询也写了一遍', 'log_inquiry', 'inquiredIn: $call', 'inquiredIn: 这次谈话', /uuid/],
    ['只有填了活动才写的那一条', 'schedule_contact', 'inCall: $call', 'inCall: $campaign.rule', /uuid/],
    ['数字那一列放不下', 'log_feedback', 'ruleVersion: $campaign.version', 'ruleVersion: 99999999999', /integer/],
  ])('%s', async (_what, action, from, to, message) => {
    const files = readTree('actions');
    const path = `actions/${action}.yaml`;
    expect(files[path]).toContain(from);
    const actions = compileActions({ ...files, [path]: files[path]!.replace(from, () => to) }, await loadSemantics(stack.fuseki.endpoint));
    const before = await footprint();
    expect(await rehearse(db, actions, await activeRun(db, stack))).toEqual([{ action, message: expect.stringMatching(message) }]);
    expect(await footprint()).toEqual(before);
  });

  test('写不进去的动作，发布存不下来，说得出是哪一个', async () => {
    await db.query('ALTER TABLE contact RENAME COLUMN channel TO channel_code');
    const saved = await createRelease(db, { createdBy: '经办人', reviewedBy: '复核人' }, stack).catch((e: Error) => e.message);
    await db.query('ALTER TABLE contact RENAME COLUMN channel_code TO channel');
    expect(saved).toMatch(/^actions\/log_contact\.yaml  effects  .*channel/);
  });
});

describe('不该提交的，一行都不写', () => {
  test.each([
    ['没有这个动作', 'delete_customer', {}, 404, /可以用 log_contact、log_feedback、log_inquiry、opt_out/],
    ['少填了', 'opt_out', {}, 400, /quote/],
    ['必填的是空白', 'opt_out', { quote: '  ' }, 400, /要写客户原话/],
    ['多填了，想换一位客户', 'opt_out', { quote: '别打了', customer_id: '900000131' }, 400, /customer_id/],
    ['没有这个活动', 'log_feedback', { campaign: 'X', outcome: 'accepted' }, 400, /PensionWeek/],
    ['没有这个答复', 'log_feedback', { campaign: 'PensionWeek', outcome: 'bought' }, 400, /accepted/],
    ['约时间不从记反馈记', 'log_feedback', { campaign: 'PensionWeek', outcome: 'callback' }, 400, /outcome/],
    ['约的日子已经过了', 'schedule_contact', { date: '2026-12-27', reason: '再说' }, 400, /^约定日期不能早于今天，今天是 2026-12-28$/],
    ['没有这一天', 'schedule_contact', { date: '2027-02-30', reason: '再说' }, 400, /^约定日期不对，没有 2027-02-30 这一天$/],
    ['没有写事由', 'schedule_contact', { date: '+3', reason: ' ' }, 400, /要写事由/],
    ['客户来问时不登记联系', 'log_contact', { connected: true }, 409, /^“登记联系”只在主动联系时用$/],
    ['客户本来就谢绝营销', 'opt_out', { quote: '别打了' }, 409, /^这位客户已经登记过谢绝营销$/],
  ])('%s', async (_what, name, params, status, message) => {
    const session = await call('900000002'); // 谢绝营销
    const before = await footprint();
    await expect(tools.submit(session, name, params)).rejects.toMatchObject({ name: 'Rejected', status, message: expect.stringMatching(message) });
    expect(await footprint()).toEqual(before);
  });

  test('主动联系时不记咨询，记反馈', async () => {
    const session = await outreach('900000141', 'WealthMaturityRenewal');
    const before = await footprint();
    await expect(tools.submit(session, 'log_inquiry', { answer: 'thinking' })).rejects.toEqual(new Rejected(409, '“记咨询”只在客户来问时用'));
    expect(await footprint()).toEqual(before);
  });

  test('以前的来电没有记坐席，不能提交', async () => {
    const { rows } = await db.query<{ id: string }>('INSERT INTO app.session (customer_id) VALUES (900000131) RETURNING session_id AS id');
    await expect(tools.submit({ id: rows[0]!.id, customerId: '900000131', operatorId: null, kind: 'outreach', campaign: null }, 'log_contact', { connected: true })).rejects.toMatchObject({ status: 403 });
  });

  test('写到一半出错，前面写的也不算', async () => {
    const session = await call('900000151');
    const before = await footprint();
    await db.query("ALTER TABLE app.action_log ADD CONSTRAINT broken CHECK (action <> 'opt_out') NOT VALID");
    await expect(tools.submit(session, 'opt_out', { quote: '别打了' })).rejects.toThrow('broken');
    await db.query('ALTER TABLE app.action_log DROP CONSTRAINT broken');
    expect(await footprint()).toEqual(before);
  });

  test('同时提交两次，只成一次', async () => {
    const [a, b] = [await outreach('900000141', 'WealthMaturityRenewal'), await outreach('900000141', 'WealthMaturityRenewal')];
    const contact = (session: Session) => tools.submit(session, 'log_contact', { connected: true });
    const outcome = async (tries: Promise<number>[]) => (await Promise.allSettled(tries)).map((r) => (r.status === 'fulfilled' ? '成' : (r.reason as Rejected).message)).sort();
    expect(await outcome([contact(a), contact(a), contact(b)])).toEqual(['成', '成', '这次谈话已经登记过联系']);
    expect(await outcome([a, b].map((s) => tools.submit(s, 'opt_out', { quote: '别打了' })))).toEqual(['成', '这位客户已经登记过谢绝营销']);
  });
});

describe('助手提议，坐席确认', () => {
  const DECLINED = { campaign: 'LargeCertificate', outcome: 'declined' };

  test('提议的时候什么都不写。确认时照着提议提交，记下是哪条回复提议的；下一句问话里告诉模型', async () => {
    const session = await call('900000181');
    const before = await footprint();
    const { llm, requests } = scripted([
      { calls: [['log_feedback', DECLINED], ['opt_out', { quote: '都别推了' }]] }, '请确认：大额存单专享记婉拒，再登记谢绝营销。', '大额存单专享已经记下婉拒。',
    ]);
    const bot = assistant(pool, tools, llm);
    const { seq, proposals, tools: used } = await bot.ask(session, '他不要大额存单，以后都别推了');
    expect(proposals).toEqual([
      { action: 'log_feedback', label: '记反馈', params: DECLINED, fields: [{ label: '活动', value: '大额存单专享' }, { label: '客户的答复', value: '婉拒' }] },
      { action: 'opt_out', label: '登记谢绝营销', params: { quote: '都别推了' }, fields: [{ label: '客户原话', value: '都别推了' }] },
    ]);
    expect(used).toEqual([]);
    expect(await footprint()).toEqual(before);

    // 改过的、别的回复里的，都不能说是助手提议的
    for (const [params, reply] of [[{ ...DECLINED, outcome: 'accepted' }, seq], [DECLINED, seq - 1], [DECLINED, 99]] as const) {
      await expect(tools.submit(session, 'log_feedback', params, reply)).rejects.toMatchObject({ status: 409 });
    }
    expect((await tools.standing(session)).waiting).toEqual(proposals);
    await tools.submit(session, 'log_feedback', DECLINED, seq);
    expect(await logged(session)).toMatchObject([{ action: 'log_feedback', params: DECLINED, reply_seq: seq }]);
    expect((await tools.standing(session)).waiting).toEqual([proposals[1]]);

    expect((await bot.ask(session, '刚才的记了吗？')).fixed).toBeNull();
    expect(requests.at(-1)!.messages.at(-1)).toEqual({ role: 'user', content: '（客户经理已经提交：记反馈，大额存单专享，婉拒）\n刚才的记了吗？' });
  });

  test('约下次联系也能提议：说几天后的，提议里就写着算好的日子，照着提交。算好的日子也告诉模型，事由不告诉', async () => {
    const session = await call('900000181');
    const { llm, requests } = scripted([{ calls: [['schedule_contact', { date: '+12', reason: '要看说明书', campaign: 'LargeCertificate' }]] }, '请确认约下次联系。']);
    const { seq, proposals } = await assistant(pool, tools, llm).ask(session, '他说十二天后再打');
    const params = { date: '2027-01-09', reason: '要看说明书', campaign: 'LargeCertificate' };
    expect(proposals).toEqual([{
      action: 'schedule_contact', label: '约下次联系', params,
      fields: [{ label: '约定日期', value: '2027-01-09' }, { label: '活动', value: '大额存单专享' }, { label: '事由', value: '要看说明书' }],
    }]);
    expect(requests[1]!.messages.at(-1)).toMatchObject({ content: '{"proposed":"约下次联系","status":"等客户经理确认，还没有写下","约定日期":"2027-01-09","活动":"大额存单专享"}' });
    await tools.submit(session, 'schedule_contact', params, seq);
    expect(await logged(session)).toMatchObject([{ action: 'schedule_contact', params, reply_seq: seq }]);
  });

  test('没有适合的活动、条件不满足时，提议也不行，告诉模型为什么', async () => {
    const session = await call('900000002');
    const { llm, requests } = scripted([{ calls: [['opt_out', { quote: '别打了' }]] }, '这位客户已经登记过谢绝营销，不用再登记。']);
    expect(await assistant(pool, tools, llm).ask(session, '他说别再打了')).toMatchObject({ proposals: [], fixed: null, text: '这位客户已经登记过谢绝营销，不用再登记。' });
    expect(requests[1]!.messages.at(-1)).toMatchObject({ role: 'tool', content: '{"error":"这位客户已经登记过谢绝营销"}' });
  });

  test('记咨询助手也能提议。约时间是页面结束时记的，助手填不了；不能卖的，提议也不行', async () => {
    const session = await call('900000181');
    const before = await footprint();
    const { llm, requests } = scripted([
      { calls: [['log_inquiry', { product: '稳健理财 90 天', answer: 'wanted' }], ['log_inquiry', { answer: 'callback' }], ['log_inquiry', { product: '股票基金丁', answer: 'wanted' }]] }, '请确认记咨询。',
    ]);
    const { seq, proposals } = await assistant(pool, tools, llm).ask(session, '他想买稳健理财 90 天');
    expect(proposals).toEqual([{
      action: 'log_inquiry', label: '记咨询', params: { product: '稳健理财 90 天', answer: 'wanted' }, fields: [{ label: '产品', value: '稳健理财 90 天' }, { label: '咨询的答复', value: '想买' }],
    }]);
    expect(requests[1]!.messages.slice(-2).map((m) => m.content)).toEqual([expect.stringContaining('wanted'), '{"error":"这款产品不能卖给这位客户：4 级，超过客户的 3 级"}']);
    expect(await footprint()).toEqual(before);
    await tools.submit(session, 'log_inquiry', proposals[0]!.params, seq);
    expect(await logged(session)).toMatchObject([{ action: 'log_inquiry', reply_seq: seq }]);
  });

  test('登记联系不给助手用', async () => {
    const session = await call('900000191');
    const { llm, requests } = scripted([{ calls: [['log_contact', {}]] }, '没有查到。']);
    expect((await assistant(pool, tools, llm).ask(session, '登记一下触达')).proposals).toEqual([]);
    expect(requests[0]!.tools!.map((t) => (t as { function: { name: string } }).function.name)).not.toContain('log_contact');
    expect(requests[1]!.messages.at(-1)).toMatchObject({ content: expect.stringMatching(/没有 log_contact 这个工具/) });
  });
});

// 放在最后：换过发布
test('没有动作的旧发布照样能推荐，只是什么都提交不了，说得出要做什么', async () => {
  const { rows } = await db.query<{ release_id: number }>(
    `INSERT INTO app.rule_release (content_hash, files)
     SELECT 'before', (SELECT jsonb_object_agg(path, content) FROM jsonb_each(files) AS f (path, content) WHERE path NOT LIKE 'actions/%')
     FROM app.rule_release WHERE release_id = $1 RETURNING release_id`, [releaseId]);
  await activate(db, rows[0]!.release_id, AS_OF, stack);
  const session = await call('900000191');
  expect((await tools.call(session, 'recommend', {})).items.map((i) => i.campaign)).toEqual(['TimeDepositRenewal']);
  expect((await tools.catalog()).definitions.map((d) => d.function.name)).toEqual(['find_products', 'compare_products', 'recommend', 'explain', 'why_not', 'campaign_detail']);
  await expect(tools.submit(session, 'log_contact', { connected: true })).rejects.toEqual(new Rejected(404, '正在运行的发布里没有动作，先存一个新的发布'));
});
