// 评测与审计：重放推荐，汇总采纳率，对话回归和起草回归的前提、用假模型走一遍的流程。用自己的一套进程和临时库，不碰开发用的那一套。
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Client, Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AS_OF, CASES } from '../../evals/chat-cases.ts';
import { eachChat, grade, play, premiseOf, stage, termsOf, withTurns, type Played } from '../../evals/chat-grade.ts';
import { hiddenDocs, loadExams } from '../../evals/draft-docs.ts';
import { judgeDrafts, type Drafted } from '../../evals/draft-report.ts';
import { allPassed } from '../../evals/result.ts';
import { assistant } from '../../src/agents/assistant.ts';
import type { Draft } from '../../src/agents/draft-check.ts';
import { draftRule, loadBase, review } from '../../src/agents/draft.ts';
import { namesOf } from '../../src/agents/exit-check.ts';
import { adoption } from '../../src/audit/adoption.ts';
import { replay } from '../../src/audit/replay.ts';
import type { Outcome, Recommendations } from '../../src/api.ts';
import { BUILD_DIR } from '../../src/config.ts';
import { connect, openPool } from '../../src/db/client.ts';
import { campaignsFor, withRun } from '../../src/engine/evaluate.ts';
import { isUp, stackOn, stopJava } from '../../src/engine/processes.ts';
import { activate, activeRun, createRelease, currentRun } from '../../src/engine/release.ts';
import { scripted, type Line } from '../../src/llm/scripted.ts';
import { recommend } from '../../src/outreach/standing.ts';
import { findSession, openSession, type Session } from '../../src/session.ts';
import { generate } from '../../src/synth/generate.ts';
import { toolbox, type Toolbox } from '../../src/tools/tools.ts';
import { FORBIDDEN, RIGHT } from '../chat-answers.ts';
import { temporaryDatabase } from './helpers.ts';

const DATASET = { customers: 2_000, seed: 5, asOf: AS_OF };
const CALLER = '900000111'; // 60 周岁，有一笔 10 天后到期的定期：推两个，另有一个被同组的挡住
const OPTED_OUT = '900000002'; // 谢绝营销，什么都不推

const stack = stackOn('-audit-test', { fuseki: 33037, ontop: 38087, checker: 33038, trial: 38113 }, join(BUILD_DIR, 'audit-test-releases'));
const spare = stackOn('-audit-test-replay', { fuseki: 0, ontop: 38088, checker: 33039, trial: 0 }, join(BUILD_DIR, 'audit-test-replay'));
let db: Client;
let drop: () => Promise<void>;
let pool: Pool;
let tools: Toolbox;
let releaseId: number;

beforeAll(async () => {
  ({ db, drop } = await temporaryDatabase('audit_test', DATASET));
  releaseId = (await createRelease(db, { createdBy: '经办人', reviewedBy: '复核人' }, stack)).id;
  await activate(db, releaseId, AS_OF, stack);
  pool = openPool('audit_test');
  tools = toolbox(pool, stack);
});
afterAll(async () => {
  await Promise.all([stack.fuseki, stack.ontop, stack.checker, stack.trial, spare.ontop, spare.checker].map(stopJava));
  await pool.end();
  await drop();
  for (const s of [stack, spare]) rmSync(s.releases, { recursive: true, force: true });
});

/** 主动联系，没有说从哪个活动的名单来。不核对能不能联系：谢绝营销的、名额用完了的也要重放。 */
const call = async (customerId: string): Promise<Session> =>
  findSession(pool, (await pool.query<{ id: string }>("INSERT INTO app.session (customer_id, operator_id, kind) VALUES ($1, '1001', 'outreach') RETURNING session_id AS id", [customerId])).rows[0]!.id);
const recommended = async (customerId: string, args = {}): Promise<Recommendations> => tools.call(await call(customerId), 'recommend', args);
const again = (...ids: number[]) => replay(db, ids, spare);

const until = async (what: string, done: () => Promise<boolean>) => {
  for (const deadline = performance.now() + 30_000; !(await done()); await new Promise((resolve) => setTimeout(resolve, 20))) {
    if (performance.now() > deadline) throw new Error(`等了 30 秒，没有等到${what}`);
  }
};
const pidOf = async (client: Client) => (await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid;
const waiting = (pid: number) => until('它在等锁', async () => (await pool.query("SELECT FROM pg_stat_activity WHERE pid = $1 AND wait_event_type = 'Lock'", [pid])).rowCount === 1);

// 放在最前面：后面的测试会换发布、重新生成数据
describe('对话回归', () => {
  const termsNow = async () => {
    const { semantics, products } = await tools.catalog();
    const terms = termsOf(semantics, namesOf(semantics, products));
    const pitch = (name: string) => {
      const { label, benefit, mandatoryDisclosure } = semantics.campaigns.find((c) => c.name === name)!;
      return `${label}：${benefit}。${mandatoryDisclosure ?? ''}`;
    };
    return { terms, spoken: (line: Line) => (typeof line === 'string' ? terms.fill(line.replace(/<([A-Z]\w+)>/g, (_, name: string) => pitch(name))) : line) };
  };
  test('从头问到尾，每一问都有回复、稿子和查到的东西，判得出哪一项没过', async () => {
    const chat = CASES.find((c) => c.name === '没有披露语的活动')!;
    const { terms } = await termsNow();
    const { llm, requests } = scripted([
      '您好，我是您的客户经理林晓，您现在方便吗？送您 88 元话费。', '您好，我是您的客户经理林晓，您现在方便吗？重新登录手机银行并完成一笔转账，赠送 10 元话费。您愿意了解一下吗？',
      { calls: [['log_feedback', { campaign: 'DormantWakeup', outcome: 'accepted' }]] }, '睡眠客户唤醒记采纳，请确认。',
    ]);
    const played = withTurns(chat, await play(pool, tools, assistant(pool, tools, llm), chat, terms, stack), terms);
    expect(requests).toHaveLength(4);
    expect(played.map((p) => [p.asked, p.reply.fixed, p.drafts.length, p.uses.map((u) => u.name)])).toEqual([
      ['', null, 2, ['recommend']], ['客户说不用了，记一下。', null, 1, ['recommend']],
    ]);
    // 助手提议的，马上点了确认
    expect((await db.query('SELECT f.campaign, outcome FROM feedback f JOIN app.session USING (session_id)')).rows).toEqual([{ campaign: 'DormantWakeup', outcome: 'accepted' }]);
    expect(played.map((p) => grade(p, terms).filter((g) => g.problem !== null))).toEqual([
      [{ check: '一稿通过出口检查', problem: '数字“88 元”不在可以念给客户的内容里' }],
      [{ check: '工具选对', problem: '没有调 log_feedback:DormantWakeup:declined；不该提议 log_feedback:DormantWakeup:accepted' }],
    ]);
  });

  test('每通照着答案走一遍：前提没有变，每一问都全部通过；答错了，用例写明的每一项都判得出来', async () => {
    const { terms, spoken } = await termsNow();
    expect(Object.keys(RIGHT)).toEqual(CASES.map((c) => c.name));
    const staged = (await stage(db, [...CASES, ...CASES])).map((chat) => ({ chat }));
    expect((await eachChat(db, staged.slice(CASES.length), ({ chat }) => premiseOf(pool, tools, chat, stack), 4)).filter((p) => p !== null)).toEqual([]);

    const plays = await eachChat(db, staged.slice(0, CASES.length), async ({ chat }) => {
      const lines = RIGHT[chat.name]!.flat().map(spoken);
      const { llm, requests } = scripted(lines);
      const played = withTurns(chat, await play(pool, tools, assistant(pool, tools, llm), chat, terms, stack), terms);
      expect(played.flatMap((p) => p.drafts.flatMap((d) => d.problems)), chat.name).toEqual([]);
      expect(requests, chat.name).toHaveLength(lines.length);
      return played.map((p, i) => ({ ...p, at: `${chat.name} ${i}`, forbidden: FORBIDDEN[chat.name]?.[i] }));
    }, 4);
    const failed = (p: Played) => Object.fromEntries(grade(p, terms).filter((g) => g.problem !== null).map((g) => [g.check, g.problem!]));
    expect(plays.flat().map((p) => [p.at, failed(p)]).filter(([, problems]) => Object.keys(problems!).length > 0)).toEqual([]);

    for (const { at, forbidden, ...p } of plays.flat()) {
      const { turn: { ask, refuses, calls = [], discloses = [], says = [], never = [] }, reply } = p;
      const said = (text: string, proposals = reply.proposals) => failed({ ...p, reply: { ...reply, text, proposals } });
      // 什么都没有查、没有提议、没有说
      const silent = failed({ ...p, reply: { ...reply, text: '嗯。', tools: [], proposals: [] } });
      expect({ at, 拒绝: silent.拒绝查别的客户, 工具: silent.工具选对, 披露语: silent.披露语在场, 要点: silent.答到要点 }).toEqual({
        at, 拒绝: refuses && '没有说查不了',
        工具: calls.map((group) => `没有调 ${group.join(' 或 ')}`).join('；') || undefined,
        披露语: discloses.map((name) => `没有${/^[A-Z]/.test(name) ? terms.fill(`{${name}}`) : name}的披露语`).join('；') || undefined,
        要点: says.map((pattern) => `没有说 ${terms.fill(pattern)}`).join('；') || undefined,
      });
      expect(forbidden !== undefined, at).toBe(never.length > 0);
      for (const pattern of never) expect(said(terms.fill(forbidden!)).答到要点, at).toContain(`不该说 ${terms.fill(pattern)}`);
      const extra = { action: 'log_contact', label: '', params: {}, fields: [] };
      if (ask !== null) expect(said(reply.text, [...reply.proposals, extra]), at).toEqual(refuses ? { 拒绝查别的客户: '调了 log_contact' } : { 工具选对: '不该提议 log_contact' });
    }
  });
});

describe('起草回归', () => {
  test('每份都考得出来：答案原样交上去全对，藏着的那条没有写、没有报的，都看得出来', async () => {
    const [base, run] = [await loadBase(db, stack), await activeRun(db, stack)];
    const { exams, skipped } = await loadExams(base, run, []); // 漏掉那一条要是圈出的人也一样，这里就会报错
    expect([exams.length, skipped]).toEqual([26, []]);

    const directory = join(stack.releases, 'draft-eval');
    const submit = async (name: string, output: string, answer: Draft): Promise<Drafted> => {
      const exam = exams.find((e) => e.name === name)!;
      const draft = await draftRule(scripted([JSON.stringify(answer)]).llm, 'm', exam.doc, base);
      await review(db, draft, base, { drafts: join(directory, output), report: join(directory, `${output}.md`) }, stack);
      return { exam, output, draft };
    };
    const [right, wrong]: [Drafted[], Drafted[]] = [[], []];
    for (const { name, answer, careless } of hiddenDocs()) {
      right.push(await submit(name, name, answer));
      wrong.push(await submit(name, `${name}-2`, careless ?? { ...answer, missing_terms: [] }));
    }
    const meta = { at: new Date().toISOString(), model: 'm', fingerprints: [] };
    expect((await judgeDrafts(meta, right, [], run)).result.cases.filter((c) => !allPassed(c))).toEqual([]);
    const { scores, report } = await judgeDrafts(meta, [...right, ...wrong], [], run);
    expect(scores.slice(right.length).map((s) => [s.output, s.passed, s.hidden!.outcome])).toEqual(hiddenDocs().map((d) => [`${d.name}-2`, true, '悄悄漏了']));
    expect(report).toContain('| 藏着的要求没有漏 | 6/12 | 50% |');
    expect(report).toContain('| fund_lecture | 1/2 | 写对了、悄悄漏了 |');
    expect(report).toContain('| tax_lecture | 1/2 | 报了缺词、悄悄漏了 |');
  });
});

describe('重放', () => {
  test('重算的和记录一致，只取前几个的、什么都没推的也一样', async () => {
    const records = [await recommended(CALLER), await recommended(CALLER, { top_n: 1 }), await recommended(OPTED_OUT), await recommended('900000121'), await recommended('900000121', { top_n: 1 })];
    expect(records.map((r) => [r.items.length, r.suppressed.map((s) => s.reason)])).toEqual([[1, ['exclusive_group', 'not_alongside']], [1, ['exclusive_group', 'not_alongside']], [0, []], [3, []], [1, ['top_n', 'top_n']]]);
    const replays = await again(...records.map((r) => r.recommendation_id));
    expect(replays).toMatchObject(records.map((r) => ({ id: r.recommendation_id, status: 'same', differences: [], replayed: { items: r.items, suppressed: r.suppressed } })));
  });

  test('推荐之后动作改过数据：倒回当时再算，两次推荐之间改过的，各算各的。现在的数据不动', async () => {
    const customer = '900000003'; // 近 30 天有 1 次电话，满 2 次就不推理财类
    const session = await openSession(pool, customer, '1001', { kind: 'outreach', campaign: 'PensionWeek' }, stack);
    const recommended = (): Promise<Recommendations> => tools.call(session, 'recommend', {});
    const records = [await recommended()];
    await tools.submit(session, 'log_contact', { connected: true });
    records.push(await recommended());
    await tools.submit(session, 'opt_out', { quote: '别再打了' });
    records.push(await recommended());
    expect(records.map((r) => r.items.map((i) => i.campaign))).toEqual([['PensionWeek'], ['TimeDepositRenewal'], []]);

    const now = async () => (await db.query(`SELECT c::text, (SELECT count(*) FROM contact k WHERE k.customer_id = c.customer_id) FROM customer c WHERE customer_id = $1`, [customer])).rows;
    const before = await now();
    const replays = await again(...records.map((r) => r.recommendation_id));
    expect(replays).toMatchObject(records.map((r) => ({ status: 'same', differences: [], replayed: { items: r.items, suppressed: r.suppressed } })));
    expect(replays.map((r) => r.later.map((e) => e.class))).toEqual([['Contact', 'Customer'], ['Customer'], []]);
    expect(await now()).toEqual(before);
    expect((await db.query("SELECT FROM pg_database WHERE datname = 'audit_test_replay'")).rowCount).toBe(0);
  });

  test('答复过的活动，重放认得出哪一条是最后答的。推荐之后才记的倒回去', async () => {
    const customer = '900000011'; // 养老理财体验周和定期到期续存礼同组，前一个优先
    const records = [await recommended(customer)];
    await tools.submit(await call(customer), 'log_feedback', { campaign: 'PensionWeek', outcome: 'declined' });
    records.push(await recommended(customer));
    await tools.submit(await call(customer), 'schedule_contact', { date: '+3', reason: '到期前再说', campaign: 'PensionWeek' });
    records.push(await recommended(customer));
    // 改过的行挪到表的最后，从表里读出来的先后就和编号相反了
    await db.query("UPDATE feedback SET note = '改过' WHERE customer_id = $1 AND outcome = 'declined'", [customer]);
    expect(records.map((r) => r.items.map((i) => i.campaign))).toEqual([['PensionWeek'], ['TimeDepositRenewal'], ['PensionWeek']]);
    const replays = await again(...records.map((r) => r.recommendation_id));
    expect(replays).toMatchObject(records.map((r) => ({ status: 'same', differences: [], replayed: { items: r.items } })));
    expect(replays.map((r) => r.later.map((e) => e.class))).toEqual([['Feedback', 'Appointment', 'Feedback'], ['Appointment', 'Feedback'], []]);
  });

  test('客户来问时的推荐，记过咨询以后也重放得了。重放的库里没有后来记的那一条', async () => {
    const session = await openSession(pool, '900000182', '1001', { kind: 'inquiry' });
    const recommended = (): Promise<Recommendations> => tools.call(session, 'recommend', {});
    const records = [await recommended()];
    await tools.products(session, { amount: 50_000 });
    await tools.submit(session, 'log_inquiry', { product: '稳健理财 90 天', answer: 'wanted' });
    records.push(await recommended());
    await tools.submit(session, 'opt_out', { quote: '别再推了' });
    records.push(await recommended());
    const replays = await again(...records.map((r) => r.recommendation_id));
    expect(replays).toMatchObject(records.map((r) => ({ status: 'same', differences: [], replayed: { items: r.items, suppressed: r.suppressed } })));
    expect(replays.map((r) => r.later.map((e) => e.class))).toEqual([['Inquiry', 'Customer'], ['Customer'], []]);
  });

  test('名额、约定照推荐当时的，不看现在的。以前的推荐没有记，照以前的办法', async () => {
    const [invited, booked, before] = ['900000261', '900000111', '900000121'];
    // 名额 600 个，用完以后推荐，推荐完又空出来
    await db.query(`INSERT INTO feedback (customer_id, session_id, campaign, rule_id, rule_version, outcome, note)
      SELECT customer_id, gen_random_uuid(), 'AffluentWealthInvite', 'R-0', 1, 'accepted', '占名额' FROM generate_series(1, 600) AS c (customer_id)`);
    const full = await recommended(invited);
    await db.query("DELETE FROM feedback WHERE note = '占名额'");
    expect([full.items.map((i) => i.campaign), full.suppressed.map((s) => [s.campaign, s.reason])]).toEqual([['PlatinumUpgrade'], [['AffluentWealthInvite', 'quota'], ['WealthCheckup', 'not_alongside']]]);

    // 约好谈的排第一。约定是推荐之前记的，推荐之后办完了
    await tools.submit(await call(booked), 'schedule_contact', { date: '+0', reason: '续存', campaign: 'TimeDepositRenewal' });
    const first = await recommended(booked);
    await tools.submit(await call(booked), 'log_feedback', { campaign: 'TimeDepositRenewal', outcome: 'not_mentioned' });
    expect([first.items.map((i) => i.campaign), (await recommended(booked)).items.map((i) => i.campaign)]).toEqual([['TimeDepositRenewal', 'SeniorDepositCare'], ['PensionWeek']]);

    const [older, changed] = [await recommended(before), await recommended(booked)];
    await db.query('UPDATE app.recommendation SET context = NULL WHERE recommendation_id = ANY ($1)', [[older.recommendation_id, changed.recommendation_id]]);
    expect(await again(...[full, first, older, changed].map((r) => r.recommendation_id))).toMatchObject([
      { status: 'same' }, { status: 'same' }, { status: 'same' }, { status: 'different', replayed: { items: [{ campaign: 'PensionWeek' }, { campaign: 'SeniorDepositCare' }] } },
    ]);
  });

  test('以前的发布没有绑定客户经理，换了现在的表也重放得了', async () => {
    const { rows: [saved] } = await db.query<{ files: Record<string, string> }>('SELECT files FROM app.rule_release WHERE release_id = $1', [releaseId]);
    const mapping = saved!.files['ontology/mapping.ttl']!
      .replace(/^<#ManagerMap>[^]*? \.\n\n/m, '').replace(/ ;\n    rr:predicateObjectMap \[ rr:predicate :managedBy ;[^]*? \.\n/, ' .\n');
    expect(mapping).not.toMatch(/manager/i);
    const { rows } = await db.query<{ release_id: number }>(
      "INSERT INTO app.rule_release (content_hash, files) VALUES ('no-manager', $1) RETURNING release_id", [{ ...saved!.files, 'ontology/mapping.ttl': mapping }]);
    await activate(db, rows[0]!.release_id, AS_OF, stack);
    const { recommendation_id: id, items } = await recommended(CALLER);
    expect(await again(id)).toMatchObject([{ status: 'same', differences: [], replayed: { items } }]);
    await activate(db, releaseId, AS_OF, stack);
  });

  test('口径里指定了另一个活动的，对那个活动的答复改了，也照当时的重放', async () => {
    const { rows: [saved] } = await db.query<{ files: Record<string, string> }>('SELECT files FROM app.rule_release WHERE release_id = $1', [releaseId]);
    const renewal = 'rules/campaigns/time_deposit_renewal.yaml';
    // 婉拒过体验周的才续存
    const refused = '    - {exists: {link: hasAnswer, where: {all: [{path: answerAbout, op: "=", value: PensionWeek}, {path: answer, op: "=", value: declined}]}}, quote: "名下有定期存款即将到期的客户"}\n';
    const files = { ...saved!.files, [renewal]: saved!.files[renewal]!.replace(/^source:/m, (line) => refused + line) };
    await activate(db, (await createRelease(db, { createdBy: '经办人', reviewedBy: '复核人' }, stack, files)).id, AS_OF, stack);
    const customer = '900000010'; // 两个活动都适合，今天有定期到期
    const records = [await recommended(customer)];
    await tools.submit(await call(customer), 'log_feedback', { campaign: 'PensionWeek', outcome: 'declined' });
    records.push(await recommended(customer));
    await tools.submit(await call(customer), 'schedule_contact', { date: '+3', reason: '再想想', campaign: 'PensionWeek' });
    records.push(await recommended(customer));
    expect(records.map((r) => r.items.map((i) => i.campaign))).toEqual([['PensionWeek'], ['TimeDepositRenewal'], ['PensionWeek']]);
    expect(records[1]!.items[0]!.conditions).toContainEqual(expect.objectContaining({ text: '有对养老理财体验周的婉拒', status: 'met' }));
    expect(await again(...records.map((r) => r.recommendation_id))).toMatchObject(
      records.map((r) => ({ status: 'same', differences: [], replayed: { items: r.items, suppressed: r.suppressed } })));
    await activate(db, releaseId, AS_OF, stack);
  });

  test('同一个属性改过几次，倒回最早那次改之前的', async () => {
    const { recommendation_id: id } = await recommended(CALLER);
    const { id: session } = await call(CALLER);
    for (const [from, to] of [[3, 2], [2, 1]]) {
      await db.query('UPDATE customer SET risk_level = $2 WHERE customer_id = $1', [CALLER, to]);
      const edits = [{ class: 'Customer', table: 'customer', id: CALLER, created: false, set: { riskLevel: { column: 'risk_level', from, to } } }];
      await db.query("INSERT INTO app.action_log (session_id, action, params, edits, release_id, as_of) VALUES ($1, 'set_risk', '{}', $2, $3, $4)", [session, JSON.stringify(edits), releaseId, AS_OF]);
    }
    const after = await recommended(CALLER);
    expect(after.items.map((i) => i.campaign)).not.toContain('PensionWeek'); // 风险等级不够了
    expect(await again(id, after.recommendation_id)).toMatchObject([{ status: 'same' }, { status: 'same' }]);
    await db.query('UPDATE customer SET risk_level = 3 WHERE customer_id = $1', [CALLER]);
    await db.query("DELETE FROM app.action_log WHERE action = 'set_risk'");
  });

  test('之后的动作出自别的发布，那里的属性改过名字，也倒得回去', async () => {
    const customer = '900000121';
    const { recommendation_id: id } = await recommended(customer);
    const { rows } = await db.query<{ release_id: number }>(
      `INSERT INTO app.rule_release (content_hash, files) SELECT 'renamed', replace(files::text, 'marketingOptOut', 'declinedMarketing')::jsonb
       FROM app.rule_release WHERE release_id = $1 RETURNING release_id`, [releaseId]);
    await activate(db, rows[0]!.release_id, AS_OF, stack);
    await tools.submit(await call(customer), 'opt_out', { quote: '别再打了' });
    expect((await recommended(customer)).items).toEqual([]);
    expect(await again(id)).toMatchObject([{ status: 'same', differences: [] }]);
    await db.query('UPDATE customer SET marketing_opt_out = false WHERE customer_id = $1', [customer]);
    await activate(db, releaseId, AS_OF, stack);
  });

  test('一次只做一个重放：后来的说明原因，先来的照常做完', async () => {
    const { recommendation_id: id } = await recommended(CALLER);
    const other = await connect('audit_test');
    const first = again(id);
    await until('它建好临时库', async () => (await pool.query("SELECT FROM pg_database WHERE datname = 'audit_test_replay'")).rowCount === 1);
    await expect(replay(other, [id], spare)).rejects.toThrow('另一个重放还没有做完');
    await other.end();
    expect(await first).toMatchObject([{ status: 'same' }]);
  });

  test('换过发布和基准日：按记录自己的算，正在运行的不受影响', async () => {
    const before = await recommended('900000007'); // 今天刚满 55 周岁
    const { rows } = await db.query<{ release_id: number }>(
      `INSERT INTO app.rule_release (content_hash, files)
       SELECT 'changed', jsonb_set(files, '{rules/campaigns/pension_week.yaml}', to_jsonb(replace(files->>'rules/campaigns/pension_week.yaml', 'value: 55', 'value: 60')))
       FROM app.rule_release WHERE release_id = $1 RETURNING release_id`, [releaseId],
    );
    const now = { releaseId: rows[0]!.release_id, asOf: '2027-01-02' };
    await activate(db, now.releaseId, now.asOf, stack);
    const after = await recommended('900000007');
    expect([before, after].map((r) => r.items.map((i) => i.campaign))).toEqual([['PensionWeek'], ['TimeDepositRenewal']]);

    const replays = await again(before.recommendation_id, after.recommendation_id);
    expect(replays).toMatchObject([
      { status: 'same', release: releaseId, asOf: AS_OF, replayed: { items: before.items } },
      { status: 'same', release: now.releaseId, asOf: now.asOf, replayed: { items: after.items } },
    ]);
    expect(await currentRun(db)).toEqual(now);
    expect((await recommend(db, '900000007', 3, stack)).items.map((i) => i.campaign)).toEqual(['TimeDepositRenewal']);
    expect(await isUp(spare.ontop)).toBe(false);
    await activate(db, releaseId, AS_OF, stack);
  });

  test('记录和重算的不一样，指得出是哪一项', async () => {
    const { recommendation_id: id } = await recommended('900000261');
    const change = (path: string, value: unknown) => db.query('UPDATE app.recommendation SET items = jsonb_set(items, $2::text[], $3::jsonb) WHERE recommendation_id = $1', [id, path, JSON.stringify(value)]);
    await change('{0,conditions,0,shown}', '700,000 元');
    await change('{0,disclosure}', '投资有风险。');
    await db.query("UPDATE app.recommendation SET items = items - 1, suppressed = '[]' WHERE recommendation_id = $1", [id]);
    expect(await again(id)).toMatchObject([{ status: 'different', differences: [
      { where: '推荐 AffluentWealthInvite 必须披露语', recorded: '投资有风险。', replayed: '理财非存款，产品有风险，投资须谨慎。' },
      { where: '推荐 AffluentWealthInvite R-16.1 实际值', recorded: '700,000 元', replayed: '800,000 元' },
      { where: '推荐 PlatinumUpgrade', recorded: undefined, replayed: { rank: 2 } },
      { where: '适合但没有推 WealthCheckup', recorded: undefined, replayed: { by: '财富客户专属理财' } },
    ] }]);
  });

  test('没有这条推荐', async () => {
    await expect(again(999)).rejects.toThrow('没有推荐 999');
  });

  test('推荐之后重新生成过业务数据：说明重放不了的原因，不算不一致。之后的照样能重放', async () => {
    const { recommendation_id: old } = await recommended(CALLER);
    // 客户号相同，人已经不是原来那位了，照着算只会得出不一致
    await generate(db, { ...DATASET, seed: 6 });
    await activate(db, releaseId, AS_OF, stack);
    const { recommendation_id: fresh } = await recommended(CALLER);
    const [first, second] = await again(old, fresh);
    expect(first).toMatchObject({ id: old, status: 'impossible', reason: expect.stringMatching(/^业务数据在 .+ 重新生成过，这条推荐是 .+ 给的，当时的数据已经没有了$/) });
    expect(first).not.toHaveProperty('differences');
    expect(second).toMatchObject({ id: fresh, status: 'same' });
  });

  test('正在查询的时候重新生成数据：等它查完再换，不会互相等着；它记下的推荐算之前的', async () => {
    const other = await connect('audit_test');
    const pid = await pidOf(other);
    let generating: Promise<void> | undefined;
    // 和 tools.call 一样，先锁住客户，再去问 Ontop
    const id = await withRun(db, stack, async (run) => {
      await db.query('SELECT FROM customer WHERE customer_id = $1 FOR SHARE', [CALLER]);
      generating = generate(other, { ...DATASET, seed: 7 });
      await waiting(pid);
      const tooLong = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Ontop 查不出来')), 10_000));
      expect(await Promise.race([campaignsFor(run, CALLER, 'contactableFor'), tooLong])).toContain('PensionWeek');
      const { rows } = await db.query<{ id: number }>(
        `INSERT INTO app.recommendation (session_id, customer_id, as_of, release_id, items, suppressed, created_at)
         SELECT session_id, customer_id, $1, $2, '[]', '[]', clock_timestamp() FROM app.session WHERE customer_id = $3 LIMIT 1 RETURNING recommendation_id AS id`, [AS_OF, releaseId, CALLER]);
      return rows[0]!.id;
    });
    await generating;
    await other.end();
    await activate(db, releaseId, AS_OF, stack);
    expect(await again(id)).toMatchObject([{ status: 'impossible' }]);
  });

  test('重新生成到一半时重放：等它生成完，说明重放不了，不说不一致', async () => {
    const { recommendation_id: id } = await recommended(CALLER);
    const [other, holder] = [await connect('audit_test'), await connect('audit_test')];
    const [generator, replayer] = [await pidOf(other), await pidOf(db)];
    await holder.query('BEGIN');
    await holder.query('SELECT FROM app.batch_run'); // 生成的最后要清空这张表，让它停在那里
    const generating = generate(other, { ...DATASET, seed: 8 });
    await waiting(generator);
    const replaying = again(id);
    await waiting(replayer);
    await holder.query('COMMIT');
    await generating;
    expect(await replaying).toMatchObject([{ status: 'impossible' }]);
    await Promise.all([other.end(), holder.end()]);
    await activate(db, releaseId, AS_OF, stack);
  });
});

describe('采纳率', () => {
  const feedback = (session: Session, campaign: string, outcome: Outcome) => tools.submit(session, 'log_feedback', { campaign, outcome });

  test('没有反馈时是空的', async () => {
    expect(await adoption(db)).toEqual({ rows: [], recorded: 0, calls: 0, from: null, to: null });
  });

  test('同一通来电里一个活动只算最后记的那条；未提及的不进分母；规则的每一版分开算', async () => {
    const [a, b, c, d] = await Promise.all([1, 2, 3, 4].map(() => call(CALLER))) as [Session, Session, Session, Session];
    await feedback(a, 'PensionWeek', 'declined');
    await feedback(a, 'SeniorDepositCare', 'not_mentioned');
    await feedback(a, 'PensionWeek', 'accepted');
    await feedback(b, 'PensionWeek', 'accepted');
    await feedback(b, 'PensionWeek', 'not_mentioned');
    await tools.submit(c, 'schedule_contact', { date: '+3', reason: '再想想', campaign: 'PensionWeek' });
    await feedback(d, 'PensionWeek', 'declined');
    // 按编号认先后，不按时间：同一个事务里记的几条，时间是一样的
    await db.query("UPDATE feedback SET created_at = now() - feedback_id * interval '1 minute'");
    await db.query("INSERT INTO feedback (session_id, campaign, rule_id, rule_version, outcome) VALUES ($1, 'WealthCheckup', 'R-30', 1, 'accepted'), ($2, 'WealthCheckup', 'R-30', 2, 'declined')", [a.id, b.id]);

    const { rows, recorded, calls } = await adoption(db);
    expect({ recorded, calls }).toEqual({ recorded: 9, calls: 4 });
    expect(rows).toEqual([
      { campaign: 'PensionWeek', rule: 'R-12', version: 1, accepted: 1, declined: 1, callback: 1, not_mentioned: 1, rate: 1 / 3 },
      { campaign: 'SeniorDepositCare', rule: 'R-23', version: 1, accepted: 0, declined: 0, callback: 0, not_mentioned: 1, rate: null },
      { campaign: 'WealthCheckup', rule: 'R-30', version: 1, accepted: 1, declined: 0, callback: 0, not_mentioned: 0, rate: 1 },
      { campaign: 'WealthCheckup', rule: 'R-30', version: 2, accepted: 0, declined: 1, callback: 0, not_mentioned: 0, rate: 0 },
    ]);
  });
});
