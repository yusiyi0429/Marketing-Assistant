// 发布页走一遍：提交、复核、启用、回滚，每个活动的人数和手写 SQL 相同。用自己的一套进程、临时库和临时的工作目录。
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Hono } from 'hono';
import type { Client, Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { RefusedFiles, ReleaseDetail, Releases } from '../../src/api.ts';
import { BUILD_DIR, ROOT } from '../../src/config.ts';
import { openPool } from '../../src/db/client.ts';
import { runBatch, type BatchRun } from '../../src/engine/batch.ts';
import { isUp, stackOn, stopJava, type JavaService } from '../../src/engine/processes.ts';
import { activate, createRelease, currentRun } from '../../src/engine/release.ts';
import { platform } from '../../src/platform/platform.ts';
import { releaseRoutes } from '../../src/server/releases.ts';
import { contactableSql, ORACLE, SEGMENTS } from '../oracle.ts';
import { temporaryDatabase } from './helpers.ts';

const AS_OF = '2026-12-28';
const CAMPAIGNS = Object.keys(ORACLE);
const [LIN, ZHOU, CHEN] = ['1001', '1002', '1003']; // 名单里编的三位：林晓经办，周宁复核，陈默也能复核
const stack = stackOn('-releases-test', { fuseki: 33061, ontop: 38101, checker: 33062, trial: 38118 }, join(BUILD_DIR, 'releases-test-releases'));
const spare = stackOn('-releases-test-submit', { fuseki: 0, ontop: 38102, checker: 33063, trial: 0 }, join(BUILD_DIR, 'releases-test-submit'));
/** 临时的工作目录，照仓库里的抄一份。 */
const root = join(BUILD_DIR, 'releases-test-root');
let db: Client;
let drop: () => Promise<void>;
let pool: Pool;
let app: Hono;
/** 命令行存的那个，两个名字都有。 */
let first: number;
let batch: BatchRun;

beforeAll(async () => {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  for (const directory of ['ontology', 'rules', 'functions', 'actions', 'campaign_docs']) cpSync(join(ROOT, directory), join(root, directory), { recursive: true });
  ({ db, drop } = await temporaryDatabase('releases_test', { customers: 20_000, seed: 11, asOf: AS_OF }));
  first = (await createRelease(db, { createdBy: '经办人', reviewedBy: '复核人' }, stack)).id;
  await activate(db, first, AS_OF, stack);
  batch = await runBatch(db, stack);
  pool = openPool('releases_test');
  app = new Hono().route('/api/releases', releaseRoutes(pool, stack, { spare, root }));
});
afterAll(async () => {
  await Promise.all([stack.fuseki, stack.ontop, stack.checker, stack.trial, spare.ontop, spare.checker].map(stopJava));
  await pool.end();
  await drop();
  for (const directory of [root, stack.releases, spare.releases]) rmSync(directory, { recursive: true, force: true });
});

async function request<T>(path: string, body?: unknown): Promise<{ status: number; body: T }> {
  const res = await app.request(`/api/releases${path}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
  return { status: res.status, body: await res.json() as T };
}
type Refused = { error: string };
const submit = <T = ReleaseDetail>(operator = LIN) => request<T>('', { operator_id: operator });
const review = <T = ReleaseDetail>(id: number, change: string, operator = ZHOU, returned?: string) =>
  request<T>(`/${id}/reviews`, { operator_id: operator, change_id: change, ...(returned === undefined ? { verdict: 'passed' } : { verdict: 'returned', reason: returned }) });
const start = <T = Releases>(id: number, operator = ZHOU) => request<T>(`/${id}/activate`, { operator_id: operator });

/** 改临时工作目录里的一处，返回改回去的办法。 */
function change(file: string, from: string, to: string): () => void {
  const path = join(root, file);
  const original = readFileSync(path, 'utf8');
  expect(original.split(from).length, `${file} 里应当恰好有一处 ${from}`).toBe(2);
  writeFileSync(path, original.replace(from, () => to));
  return () => writeFileSync(path, original);
}
const saved = async () => (await db.query<{ id: number }>('SELECT release_id AS id FROM app.rule_release ORDER BY 1')).rows.map((r) => r.id);
/** 提交时展开的文件，做完应当都删了。 */
const leftovers = () => (existsSync(spare.releases) ? readdirSync(spare.releases) : []);
/** 这个 Ontop 在数据库里还在跑的查询。 */
const running = async ({ name }: JavaService) => (await db.query("SELECT query FROM pg_stat_activity WHERE application_name = $1 AND state = 'active'", [name])).rows;

// ---------- 改过以后的口径，照 test/oracle.ts 的写法 ----------

const WEALTH = ['PensionWeek', 'PensionAccountGift', 'IdleCashToWealth', 'WealthMaturityRenewal', 'AffluentWealthInvite', 'FundAutoInvest', 'FundTopUp'];
/** 财富客户 50 万改成 60 万；理财类 30 天内接通的电话满 2 次不联系，改成满 3 次。信用卡类的上限也是 2 次，不改。 */
function changedSql(campaign: string): string {
  const sql = contactableSql(campaign).replaceAll('>= 500000', '>= 600000');
  return WEALTH.includes(campaign) ? sql.replaceAll('AND t.connected) < 2', 'AND t.connected) < 3') : sql;
}
/** 近 3 个整月的月日均资产平均。 */
const ASSETS = `(SELECT avg(avg_aum) FROM asset_monthly a WHERE a.customer_id = c.customer_id
  AND a.month >= date_trunc('month', $1::date) - INTERVAL '3 months' AND a.month < date_trunc('month', $1::date))`;
const DEPOSITS = "(SELECT h.* FROM holding h JOIN product p USING (product_id) WHERE p.product_class IN ('TimeDeposit', 'LumpSumDeposit', 'InstallmentDeposit'))";
async function customers(sql: string): Promise<Set<string>> {
  const { rows } = await db.query<{ id: string }>(`SELECT customer_id AS id FROM customer c WHERE $1::date IS NOT NULL AND ${sql}`, [AS_OF]);
  return new Set(rows.map((r) => r.id));
}

// 按先后跑，后面的接着前面的
describe('从提交到回滚', () => {
  let id: number;
  let restore: (() => void)[];
  const [AFFLUENT, WEALTH_POLICY, CLASS] = ['rules/segments/affluent.yaml#AffluentCustomer', 'rules/policies/wealth_campaign.yaml#WealthContactPolicy', 'ontology/bank.ttl#AffluentCustomer'];

  test('没有改动时，列表里只有正在运行的，提交不了', async () => {
    expect((await request<Releases>('')).body).toEqual({
      as_of: AS_OF, working: [], releases: [{ id: first, state: 'running', created_by: '经办人', reviewed_by: '复核人', created_at: expect.any(String) }],
    });
    expect(await submit()).toEqual({ status: 409, body: { error: `工作目录和正在运行的发布 ${first} 相同，没有可以提交的` } });
  });

  test('改了文件，还没有提交就看得到改了哪几处', async () => {
    restore = [
      change('rules/segments/affluent.yaml', 'value: 500000', 'value: 600000'), change('ontology/bank.ttl', '平均不低于 50 万元。', '平均不低于 60 万元。'),
      change('rules/policies/wealth_campaign.yaml', 'op: ">=", value: 2}', 'op: ">=", value: 3}'),
    ];
    const { body } = await request<Releases>('');
    expect(body.working.map((c) => [c.id, c.kind, c.says, c.review])).toEqual([
      [CLASS, 'changed', ['说明从“近 3 个整月的月日均资产，平均不低于 50 万元。”改成“近 3 个整月的月日均资产，平均不低于 60 万元。”'], null],
      [WEALTH_POLICY, 'changed', ['条件从“近 30 天内接通的电话触达少于 2 次”改成“近 30 天内接通的电话触达少于 3 次”'], null],
      [AFFLUENT, 'changed', ['条件从“近 3 个整月的月日均资产平均不低于 500,000 元”改成“近 3 个整月的月日均资产平均不低于 600,000 元”'], null],
    ]);
  });

  test('引用了数据里没有的产品类，存不了，说得出是哪个文件的哪一行、哪个类', async () => {
    const undo = [
      change('ontology/bank.ttl', '# ---------- 类：活动和策略 ----------', ':PlatinumCard a owl:Class ; rdfs:subClassOf :CreditCard ; rdfs:label "白金卡"@zh .\n\n# ---------- 类：活动和策略 ----------'),
      change('rules/segments/affluent.yaml', '  all:\n', '  all:\n    - not_exists:\n        link: holds\n        where:\n          all:\n            - {path: ofProduct, is_a: PlatinumCard}\n'),
      change('functions/demand_deposit_total.yaml', 'is_a: DemandDeposit', 'is_a: PlatinumCard'),
    ];
    const { status, body } = await submit<RefusedFiles>();
    const line = (file: string) => readFileSync(join(root, file), 'utf8').split('\n').findIndex((l) => l.includes('PlatinumCard')) + 1;
    expect(status).toBe(409);
    expect(body.problems.map((p) => [p.file, p.line, p.message])).toEqual(['functions/demand_deposit_total.yaml', 'rules/segments/affluent.yaml'].map((file) =>
      [file, line(file), expect.stringContaining('product.product_class 里没有白金卡（PlatinumCard），也没有它的下级')]));
    expect(await saved()).toEqual([first]);
    undo.reverse().forEach((back) => back());
  });

  test('从文档采纳来的，写下的原句在文档里找不到了，存不了', async () => {
    const undo = change('ontology/bank.ttl', '# ---------- 类：活动和策略 ----------', '# campaign_docs/platinum_upgrade.md：“升级后送一头牛。”\n# ---------- 类：活动和策略 ----------');
    const { status, body } = await submit<RefusedFiles>();
    expect(status).toBe(409);
    expect(body.problems).toEqual([{ file: 'ontology/bank.ttl', line: expect.any(Number), at: '出处', message: 'campaign_docs/platinum_upgrade.md 里找不到这一句：升级后送一头牛。' }]);
    undo();
  });

  test('活动文档缺一节、权益对不上的，存不了，说得出是哪份文档、缺什么', async () => {
    const undo = [
      change('campaign_docs/pension_week.md', '## 五、注意事项\n', ''),
      change('ontology/campaigns.ttl', '每满 1 万元赠送 500 积分', '每满 1 万元赠送 800 积分'),
    ];
    const { status, body } = await submit<RefusedFiles>();
    expect(status).toBe(409);
    expect(body.problems.map((p) => [p.file, p.message])).toEqual([
      ['campaign_docs/pension_week.md', '缺“五、注意事项”这一节'],
      ['campaign_docs/time_deposit_renewal.md', expect.stringMatching(/^找不到本体里写的权益：.*800 积分/)],
    ]);
    expect(await saved()).toEqual([first]);
    undo.reverse().forEach((back) => back());
  });

  test.each([
    ['本体里改了上级', 'ontology/bank.ttl', ':PayrollCustomer a owl:Class ; rdfs:subClassOf :Customer', ':PayrollCustomer a owl:Class ; rdfs:subClassOf :AffluentCustomer', 'payroll', 'AffluentCustomer'],
    ['口径里去掉了上级', 'rules/segments/high_frequency_spender.yaml', '    - {is_a: CreditCardHolder}\n', '', 'high_frequency_spender', 'CreditCardHolder'],
  ])('下级客群的定义没有引用上级，存不了：%s', async (_what, file, from, to, segment, above) => {
    const undo = change(file, from, to);
    const { status, body } = await submit<RefusedFiles>();
    expect(status).toBe(409);
    expect(body.problems).toEqual([{ file: `rules/segments/${segment}.yaml`, line: null, at: 'when', message: expect.stringContaining(`加一条 {is_a: ${above}}`) }]);
    expect(await saved()).toEqual([first]);
    undo();
  });

  test('试跑超过时限的，存不了，说得出是哪个活动、跑了几秒；不留下半个发布，数据库里也没有还在跑的', async () => {
    const hurried = new Hono().route('/api/releases', releaseRoutes(pool, stack, { spare, root, limit: 1 }));
    const res = await hurried.request('/api/releases', { method: 'POST', body: JSON.stringify({ operator_id: LIN }), headers: { 'Content-Type': 'application/json' } });
    const { problems } = await res.json() as RefusedFiles;
    expect(res.status).toBe(409);
    expect(problems.map((p) => p.file).sort()).toEqual(readdirSync(join(root, 'rules/campaigns')).map((name) => `rules/campaigns/${name}`).sort());
    expect(problems.find((p) => p.file === 'rules/campaigns/platinum_upgrade.yaml')!.message).toMatch(/^白金卡升级（PlatinumUpgrade）照规则圈人跑了 \d+\.\d 秒还没有跑完，最多 0\.001 秒/);
    expect([await saved(), leftovers(), await running(spare.ontop), await isUp(spare.ontop)]).toEqual([[first], [], [], false]);
  });

  test('检查都过、引擎却起不来的，也不留下半个发布，说得出原因', async () => {
    const undo = change('ontology/mapping.ttl', '"birth_date"', '"no_such_column"');
    const { status, body } = await submit<Refused>();
    expect({ status, error: body.error }).toEqual({ status: 409, error: expect.stringMatching(/^没有存成发布：[^]*no_such_column/) });
    expect(await saved()).toEqual([first]);
    expect(leftovers()).toEqual([]);
    undo();
  });

  test('提交：每个活动的人数和手写 SQL 相同，例子说得出是哪一条', async () => {
    const [{ status, body }, meanwhile] = await Promise.all([submit(), submit<Refused>()]);
    expect({ status, body }).toMatchObject({ status: 201, body: { state: 'in_review', created_by: '林晓', reviewed_by: null, against: first } });
    expect(meanwhile).toEqual({ status: 409, body: { error: '有一份正在检查，等它做完再提交' } }); // 点了两下
    id = body.id;
    expect(await saved()).toEqual([first, id]);
    expect(body.changes.map((c) => c.id)).toEqual([CLASS, WEALTH_POLICY, AFFLUENT]);

    expect(body.counts!.map((c) => c.campaign).sort()).toEqual([...CAMPAIGNS].sort());
    for (const { campaign, before, after, added, removed, added_examples: more, removed_examples: fewer } of body.counts!) {
      const [old, now] = [await customers(contactableSql(campaign)), await customers(changedSql(campaign))];
      expect({ before, after, added, removed }, campaign).toEqual({ before: old.size, after: now.size, added: now.difference(old).size, removed: old.difference(now).size });
      expect([more.length, fewer.length], campaign).toEqual([Math.min(3, added), Math.min(3, removed)]);
    }
    const invite = body.counts!.find((c) => c.campaign === 'AffluentWealthInvite')!;
    expect([invite.added, invite.removed].every((n) => n > 0)).toBe(true);
    for (const text of invite.added_examples) expect(text).toMatch(/^近 30 天内接通的电话触达少于 2 次（实际：2 次.*）$/);
    for (const text of invite.removed_examples) expect(text).toMatch(/^属于财富客户（近 3 个整月的月日均资产平均不低于 600,000 元）（实际：5\d\d,[\d,.]+ 元）$/);
    expect(body.counts!.filter((c) => c.before !== c.after || c.added > 0).map((c) => c.campaign).sort()).toEqual([...WEALTH, 'PlatinumUpgrade'].sort());

    // 客群也各算各的
    const affluent = { before: await customers(SEGMENTS.AffluentCustomer!), after: await customers(`${ASSETS} >= 600000`) };
    const same = async (segment: string, label: string) => { const { size } = await customers(SEGMENTS[segment]!); return { segment, label, before: size, after: size, added: 0, removed: 0 }; };
    const left = affluent.before.difference(affluent.after).size;
    expect(left).toBeGreaterThan(0);
    expect(body.segments!.toSorted((a, b) => (a.segment < b.segment ? -1 : 1))).toEqual([
      { segment: 'AffluentCustomer', label: '财富客户', before: affluent.before.size, after: affluent.after.size, added: 0, removed: left },
      await same('CreditCardHolder', '信用卡持卡客户'), await same('DormantCustomer', '睡眠客户'), await same('FundCustomer', '基金客户'), await same('HighFrequencySpender', '高频消费客户'),
      await same('NearMaturityTimeDepositCustomer', '临期定存客户'), await same('NearRetirementCustomer', '临近退休客户'), await same('NewCustomer', '新客户'), await same('PayrollCustomer', '代发工资客户'),
      await same('SeniorCustomer', '长辈客户'), await same('WealthProductMaturityCustomer', '理财到期客户'), await same('YoungCustomer', '年轻客户'),
    ]);

    // 说明不动到人；两处都碰着专属理财，两处都写
    expect(body.changes.map((c) => [c.id, c.subject, c.sort, c.moves?.toSorted()])).toEqual([
      [CLASS, 'AffluentCustomer', '改说明', []], [WEALTH_POLICY, 'WealthContactPolicy', '改条件', [...WEALTH].sort()], [AFFLUENT, 'AffluentCustomer', '改门槛', ['AffluentCustomer', 'AffluentWealthInvite', 'PlatinumUpgrade']],
    ]);
    const between = async (from: number, to: number) => ({ from, to, count: (await customers(`${ASSETS} >= ${from} AND ${ASSETS} < ${to}`)).size });
    expect(body.changes.map((c) => c.gate)).toEqual([null, null, {
      phrase: '近 3 个整月的月日均资产平均不低于', scale: 10_000, unit: '万元', before: 500_000, after: 600_000,
      people: { side: 'left', count: left, bins: [await between(500_000, 550_000), await between(550_000, 600_000)] },
      quotes: [{ campaign: 'AffluentWealthInvite', label: '财富客户专属理财', text: '平均达到 50 万元及以上' }, { campaign: 'PlatinumUpgrade', label: '白金卡升级', text: '平均不低于 50 万元' }],
    }]);

    // 临时起的都停了，正在运行的没有动
    expect([await isUp(spare.ontop), await isUp(spare.checker), await isUp(stack.ontop)]).toEqual([false, false, true]);
    expect(leftovers()).toEqual([]);
    expect((await runBatch(db, stack)).checksum).toBe(batch.checksum);
  });

  test('提交过的不再算没有提交的；再提交，说接着复核哪一个', async () => {
    const { body } = await request<Releases>('');
    expect([body.working, body.releases.map((r) => [r.id, r.state])]).toEqual([[], [[id, 'in_review'], [first, 'running']]]);
    expect((await platform(pool, stack).todo()).releases).toBe(1);
    expect(await submit()).toEqual({ status: 409, body: { error: `内容和发布 ${id} 相同，它还没有复核完，接着复核它` } });
  });

  const refusedToStart = async () => {
    expect(await start(id)).toEqual({ status: 409, body: { error: `发布 ${id} 还没有复核完，不能启用` } });
    await expect(activate(db, id, AS_OF, stack)).rejects.toMatchObject({ name: 'Rejected', status: 409 }); // pnpm release:use 走的是这里
    expect(await currentRun(db)).toEqual({ releaseId: first, asOf: AS_OF });
  };

  test('没有复核的启用不了', refusedToStart);

  test('自己不能复核自己提交的；工号、原因、改动、发布不对的，都说得出来', async () => {
    expect(await review(id, AFFLUENT, LIN)).toEqual({ status: 409, body: { error: '这一份是林晓提交的，经办和复核不能是同一个人' } });
    expect(await review(id, AFFLUENT, '9999')).toEqual({ status: 400, body: { error: '没有这个工号，请重新签入' } });
    expect((await submit('9999')).status).toBe(400);
    expect(await review<Refused>(id, AFFLUENT, ZHOU, '  ')).toMatchObject({ status: 400, body: { error: expect.stringContaining('退回要写原因') } });
    expect((await review(id, 'rules/segments/affluent.yaml#没有这一处')).status).toBe(404);
    expect([(await request('/99')).status, (await request('/99999999999')).status, (await start(99)).status, (await review(99, AFFLUENT)).status]).toEqual([404, 404, 404, 404]);
    expect((await request<ReleaseDetail>(`/${id}`)).body.changes.every((c) => c.review === null)).toBe(true);
  });

  test('有一处退回的，仍然启用不了', async () => {
    await review(id, CLASS);
    await review(id, WEALTH_POLICY);
    const { status, body } = await review(id, AFFLUENT, ZHOU, ' 60 万没有依据 ');
    expect({ status, body }).toMatchObject({ status: 200, body: { state: 'returned', reviewed_by: null } });
    expect(body.changes.map((c) => c.review)).toEqual([
      { verdict: 'passed', reason: null, by: '周宁', at: expect.any(String) }, { verdict: 'passed', reason: null, by: '周宁', at: expect.any(String) },
      { verdict: 'returned', reason: '60 万没有依据', by: '周宁', at: expect.any(String) },
    ]);
    await refusedToStart();
  });

  test('一次通过其余的：只通过不动到人的；自己提交的不行，退回的不动，单独通过的还记着原来是谁', async () => {
    const rest = <T = ReleaseDetail>(who: string) => request<T>(`/${id}/pass-rest`, { operator_id: who });
    await db.query('DELETE FROM app.release_review WHERE release_id = $1 AND change_id = $2', [id, CLASS]);
    expect(await rest(LIN)).toEqual({ status: 409, body: { error: '这一份是林晓提交的，经办和复核不能是同一个人' } });
    const { status, body } = await rest(CHEN);
    expect({ status, body }).toMatchObject({ status: 200, body: { state: 'returned', reviewed_by: null } });
    expect(body.changes.map((c) => [c.review?.verdict, c.review?.reason, c.review?.by])).toEqual([['passed', null, '陈默'], ['passed', null, '周宁'], ['returned', '60 万没有依据', '周宁']]);
    expect(await rest(CHEN)).toEqual({ status: 409, body: { error: expect.stringContaining('没有能一次通过的') } });
    await refusedToStart();
  });

  test('动到人的一次通过不了，要一处一处来', async () => {
    await db.query('DELETE FROM app.release_review WHERE release_id = $1', [id]);
    const { status, body } = await request<ReleaseDetail>(`/${id}/pass-rest`, { operator_id: ZHOU });
    expect({ status, body }).toMatchObject({ status: 200, body: { state: 'in_review', reviewed_by: null } });
    expect(body.changes.map((c) => c.review?.verdict ?? null)).toEqual(['passed', null, null]);
    await refusedToStart();
    await review(id, WEALTH_POLICY);
    expect((await review(id, AFFLUENT, ZHOU, '60 万没有依据')).body.state).toBe('returned');
  });

  test('改了主意，全部通过，就记上复核人，能启用；复核完的不能再改', async () => {
    expect((await review(id, AFFLUENT)).body).toMatchObject({ state: 'ready', created_by: '林晓', reviewed_by: '周宁' });
    expect((await platform(pool, stack).todo()).releases).toBe(1); // 等着启用
    expect(await request(`/${id}/pass-rest`, { operator_id: ZHOU })).toEqual({ status: 409, body: { error: `发布 ${id} 已经复核完了，不能再改` } });
    expect(await review(id, AFFLUENT, ZHOU, '再想想')).toEqual({ status: 409, body: { error: `发布 ${id} 已经复核完了，不能再改` } });
    expect(await submit()).toEqual({ status: 409, body: { error: `内容和发布 ${id} 相同，它不用再复核，直接启用它` } });
  });

  test('启用以后，批量圈到的人数和提交时算的相同，基准日没有变', async () => {
    const { counts } = (await request<ReleaseDetail>(`/${id}`)).body;
    const { status, body } = await start(id);
    expect([status, body.as_of, body.releases.map((r) => [r.id, r.state])]).toEqual([200, AS_OF, [[id, 'running'], [first, 'ready']]]);
    expect((await platform(pool, stack).todo()).releases).toBe(0); // 原来的那个也能启用，可是比正在运行的旧
    expect((await runBatch(db, stack)).counts).toEqual(Object.fromEntries(counts!.map((c) => [c.campaign, c.after])));
    expect(await start(id)).toEqual({ status: 409, body: { error: `发布 ${id} 已经在运行` } });
    expect((await review(id, AFFLUENT, ZHOU, '晚了')).status).toBe(409);
  });

  test('回滚到原来的不用再复核，批量的校验和与原来相同', async () => {
    expect((await start(first)).body.releases.map((r) => [r.id, r.state])).toEqual([[id, 'ready'], [first, 'running']]);
    expect(await runBatch(db, stack)).toMatchObject({ counts: batch.counts, checksum: batch.checksum });
    restore.forEach((back) => back());
  });

  test('切换失败的换回原来的，报出原因', async () => {
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO app.rule_release (content_hash, files, created_by, reviewed_by)
       SELECT 'unstartable', jsonb_set(files, '{ontology/mapping.ttl}', to_jsonb(replace(files->>'ontology/mapping.ttl', '"birth_date"', '"no_such_column"'))), '林晓', '周宁'
       FROM app.rule_release WHERE release_id = $1 RETURNING release_id AS id`, [first]);
    const broken = rows[0]!.id;
    expect(await start<Refused>(broken)).toEqual({ status: 409, body: { error: expect.stringMatching(/^没有切换成功，生效的仍是原来的发布：[^]*no_such_column/) } });
    expect([await currentRun(db), await isUp(stack.ontop), await isUp(stack.fuseki)]).toEqual([{ releaseId: first, asOf: AS_OF }, true, true]);
    // 没有记和谁比的，和前一个发布比
    const { body } = await request<ReleaseDetail>(`/${broken}`);
    expect(body).toMatchObject({ against: null, counts: null, segments: null });
    expect(body.changes.map((c) => [c.id, c.moves])).toEqual([CLASS, 'ontology/mapping.ttl#CustomerMap', WEALTH_POLICY, AFFLUENT].map((change) => [change, null]));
  });

  test('新客群没有活动用，写明圈到几位，不动到人，一次通过就能启用；以前存的人数只有活动的，不能一次通过', async () => {
    const undo = change('ontology/bank.ttl', '# ---------- 类：活动和策略 ----------',
      ':NoTimeDepositCustomer a owl:Class ; rdfs:subClassOf :Customer ; rdfs:label "未持有定期存款的客户"@zh ;\n    :definedIn "rules/segments/no_time_deposit.yaml" .\n\n# ---------- 类：活动和策略 ----------');
    const file = join(root, 'rules/segments/no_time_deposit.yaml');
    writeFileSync(file, 'segment: NoTimeDepositCustomer\nversion: 1\nsubject: Customer\nwhen:\n  all:\n    - not_exists:\n        link: holds\n        where:\n          all:\n            - {path: ofProduct, is_a: TimeDeposit}\n');
    const { status, body } = await submit();
    expect(status).toBe(201);
    const { size } = await customers(`NOT EXISTS (SELECT FROM ${DEPOSITS} h WHERE h.customer_id = c.customer_id)`);
    expect(body.segments!.find((s) => s.segment === 'NoTimeDepositCustomer')).toEqual({ segment: 'NoTimeDepositCustomer', label: '未持有定期存款的客户', before: null, after: size, added: size, removed: 0 });
    const note = `圈到 ${size.toLocaleString('en-US')} 人，还没有活动用`;
    expect(body.changes.map((c) => [c.subject, c.sort, c.note, c.moves, c.gate])).toEqual(Array(2).fill(['NoTimeDepositCustomer', '新客群', note, [], null]));

    const rest = () => request<ReleaseDetail>(`/${body.id}/pass-rest`, { operator_id: ZHOU });
    const { rows: [kept] } = await db.query<{ counts: { campaigns: unknown } }>('SELECT counts FROM app.rule_release WHERE release_id = $1', [body.id]);
    const store = (counts: unknown) => db.query('UPDATE app.rule_release SET counts = $2 WHERE release_id = $1', [body.id, JSON.stringify(counts)]);
    await store(kept!.counts.campaigns);
    const old = (await request<ReleaseDetail>(`/${body.id}`)).body;
    expect([old.counts, old.segments, old.changes.map((c) => c.moves)]).toEqual([body.counts, null, [null, null]]);
    expect((await rest()).status).toBe(409);
    await store(kept!.counts);
    expect((await rest()).body).toMatchObject({ state: 'ready', reviewed_by: '周宁' });
    rmSync(file);
    undo();
  });
});

test('两个名字都没有的是第一个发布，不用复核；没有可以比的', async () => {
  await db.query('UPDATE app.rule_release SET created_by = NULL, reviewed_by = NULL WHERE release_id = $1', [first]);
  expect((await request<ReleaseDetail>(`/${first}`)).body).toMatchObject({ created_by: null, reviewed_by: null, changes: [] });
  await activate(db, first, AS_OF, stack);
  expect(await currentRun(db)).toEqual({ releaseId: first, asOf: AS_OF });
});
