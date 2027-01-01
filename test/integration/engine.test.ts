// 引擎的验收：发布、批量、在线评估、证据、切换。用自己的一套进程和临时库，不碰开发用的那一套。
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { stringify } from 'yaml';
import { BUILD_DIR } from '../../src/config.ts';
import { connect } from '../../src/db/client.ts';
import { runBatch, type BatchRun } from '../../src/engine/batch.ts';
import { campaignsFor, evidence, explain } from '../../src/engine/evaluate.ts';
import { isUp, stackOn, stopJava } from '../../src/engine/processes.ts';
import { activate, activeRun, createRelease, currentRun, type ActiveRun } from '../../src/engine/release.ts';
import { recommend } from '../../src/outreach/standing.ts';
import { slowCampaigns } from '../../src/quality/speed.ts';
import { compileRules } from '../../src/rules/compile.ts';
import { generate as generateRules } from '../../src/rules/generate.ts';
import { checkHealth } from '../../src/rules/health.ts';
import { parseRules, RuleProblems } from '../../src/rules/load.ts';
import { loadSemantics } from '../../src/semantic/semantics.ts';
import { generate as generateData } from '../../src/synth/generate.ts';
import { goldenCustomers } from '../../src/synth/golden.ts';
import { select } from '../../src/sparql.ts';
import { contactableSql, ORACLE, SEGMENTS, suitableSql } from '../oracle.ts';
import { customersFrom, expectSameCustomers, inParallel, temporaryDatabase } from './helpers.ts';

const AS_OF = '2026-12-28';
const CAMPAIGNS = Object.keys(ORACLE);
const WEALTH_CAMPAIGNS = [
  'PensionWeek', 'PensionAccountGift', 'IdleCashToWealth', 'WealthMaturityRenewal', 'AffluentWealthInvite', 'FundAutoInvest', 'FundTopUp',
];
/** 两层各比各的：规则推出的关系、独立查询的文件、手写的 SQL。 */
const LAYERS = [
  { layer: '适合', relation: 'suitableFor', query: 'suitable.rq', sql: suitableSql },
  { layer: '能联系', relation: 'contactableFor', query: 'match.rq', sql: contactableSql },
] as const;
const golden = goldenCustomers(AS_OF);
const SIGNED = { createdBy: '经办人', reviewedBy: '复核人' };

const stack = stackOn('-test', { fuseki: 33032, ontop: 38082, checker: 33033, trial: 38111 }, join(BUILD_DIR, 'test-releases'));
let db: Client;
let drop: () => Promise<void>;
let releaseId: number;
let run: ActiveRun;
let batch: BatchRun;

beforeAll(async () => {
  ({ db, drop } = await temporaryDatabase('engine_test', { customers: 20_000, seed: 11, asOf: AS_OF }));
  releaseId = (await createRelease(db, SIGNED, stack)).id;
  await activate(db, releaseId, AS_OF, stack);
  run = await activeRun(db, stack);
  batch = await runBatch(db, stack);
});
afterAll(async () => {
  await Promise.all([stack.fuseki, stack.ontop, stack.checker, stack.trial].map(stopJava));
  await drop();
  rmSync(stack.releases, { recursive: true, force: true });
});

/** 批量结果里每个活动的客户。 */
async function matches(runId: number): Promise<Map<string, string[]>> {
  const { rows } = await db.query<{ campaign: string; customers: string[] }>(
    'SELECT campaign, array_agg(customer_id::text) AS customers FROM app.match WHERE run_id = $1 GROUP BY 1', [runId],
  );
  return new Map(rows.map((r) => [r.campaign, r.customers]));
}
/** 手写 SQL 圈出的人。有的活动适不适合用不到基准日，参数也要出现一次。 */
async function expected(campaign: string, asOf: string, sql = contactableSql): Promise<string[]> {
  return meeting(sql(campaign), asOf);
}
async function meeting(condition: string, asOf = AS_OF): Promise<string[]> {
  const { rows } = await db.query<{ customer_id: string }>(`SELECT customer_id FROM customer c WHERE $1::date IS NOT NULL AND ${condition}`, [asOf]);
  return rows.map((r) => r.customer_id);
}
const inferred = (relation: string, campaign: string) => customersFrom(run.endpoint, `SELECT DISTINCT ?c WHERE { ?c :${relation} :${campaign} }`);
const independent = (directory: string, file: string) => customersFrom(run.endpoint, readFileSync(join(directory, file), 'utf8'));

describe('圈客结果', () => {
  test.for(CAMPAIGNS)('%s：适合的、能联系的，各自规则、独立查询、手写 SQL 圈出的人相同', async (campaign, { task }) => {
    for (const { layer, relation, query, sql } of LAYERS) {
      const bySql = await expected(campaign, AS_OF, sql);
      expect(bySql.length).toBeGreaterThan(0);
      expectSameCustomers(await inferred(relation, campaign), bySql, `${layer}，规则`);
      expectSameCustomers(await independent(run.directory, `${campaign}.${query}`), bySql, `${layer}，独立查询`);
    }
    // 批量圈的是能联系的
    const contactable = await expected(campaign, AS_OF);
    task.meta.customers = contactable.length;
    expect(batch.counts[campaign]).toBe(contactable.length);
    expectSameCustomers((await matches(batch.runId)).get(campaign) ?? [], contactable, '批量');
  });

  test.each(Object.entries(SEGMENTS))('%s：规则推出的客群和手写 SQL 圈出的人相同', async (segment, sql) => {
    const bySql = await meeting(sql);
    expect(bySql.length).toBeGreaterThan(0);
    expectSameCustomers(await customersFrom(run.endpoint, `SELECT DISTINCT ?c WHERE { ?c a :${segment} }`), bySql);
  });

  test('风险等级为空的客户不出现在任何理财类活动里，别的活动里有', async () => {
    const { rows } = await db.query<{ campaign: string }>(
      'SELECT DISTINCT campaign FROM app.match JOIN customer USING (customer_id) WHERE run_id = $1 AND risk_level IS NULL', [batch.runId],
    );
    const campaigns = rows.map((r) => r.campaign);
    expect(campaigns.filter((c) => WEALTH_CAMPAIGNS.includes(c))).toEqual([]);
    expect(campaigns.length).toBeGreaterThan(5);
  });
});

describe('黄金客户', () => {
  test('批量和在线评估给出的活动，都和预期一个不多一个不少', async () => {
    const byCampaign = await matches(batch.runId);
    for (const c of golden) {
      const id = String(c.id);
      const wanted = [...c.suitable].sort();
      expect(CAMPAIGNS.filter((k) => byCampaign.get(k)!.includes(id)).sort(), `批量 ${id} ${c.note}`).toEqual(wanted);
      expect((await campaignsFor(run, id, 'contactableFor')).sort(), `在线 ${id} ${c.note}`).toEqual(wanted);
    }
  });

  test('谢绝营销的客户：适合的列得出来，一个也不能联系，什么都不推', async () => {
    const id = '900000002'; // 57 周岁，有一笔 10 天后到期的定期
    expect((await campaignsFor(run, id, 'suitableFor')).sort()).toEqual(['PensionWeek', 'TimeDepositRenewal']);
    expect(await campaignsFor(run, id, 'contactableFor')).toEqual([]);
    expect(await recommend(db, id, 3, stack)).toMatchObject({ items: [], suppressed: [] });
    expect(await explain(db, id, 'PensionWeek', stack)).toMatchObject({ suitable: true, contactable: false });
  });

  // 没过的那几条，照 golden.ts 里每位客户的说明手写。证据里说得出是哪一天、几岁
  test.each<[string, string, string, { suitable: boolean; failed: string[] }]>([
    ['测评刚满 12 个月', '900000015', 'PensionWeek', { suitable: false, failed: ['WealthSuitabilityPolicy.2 1 年'] }],
    ['测评差一天满', '900000014', 'PensionWeek', { suitable: true, failed: [] }],
    ['89 天前婉拒', '900000016', 'PensionWeek', { suitable: true, failed: ['CampaignContactPolicy.2 1 条，最近一条 89 天前答复'] }],
    ['89 天前婉拒，别的活动不停', '900000016', 'TimeDepositRenewal', { suitable: true, failed: [] }],
    ['先婉拒后约时间', '900000019', 'PensionWeek', { suitable: true, failed: [] }],
    ['先婉拒后未提及', '900000020', 'PensionWeek', { suitable: true, failed: ['CampaignContactPolicy.2 1 条，最近一条 20 天前答复'] }],
    ['17 周岁，存款', '900000023', 'TimeDepositRenewal', { suitable: true, failed: ['CampaignContactPolicy.3 17 周岁'] }],
    ['17 周岁，理财', '900000023', 'IdleCashToWealth', { suitable: false, failed: ['WealthSuitabilityPolicy.3 17 周岁', 'CampaignContactPolicy.3 17 周岁'] }],
  ])('新加的三条：%s', async (_what, id, campaign, { suitable, failed }) => {
    const seen = await explain(db, id, campaign, stack);
    expect({ suitable: seen.suitable, contactable: seen.contactable }).toEqual({ suitable, contactable: failed.length === 0 });
    expect(seen.conditions.filter((k) => k.status !== 'met').map((k) => `${k.id} ${k.shown ?? '缺数据'}`)).toEqual(failed);
  });

  // 不适合的客户，恰好是这一条没过，实际值也对。照 golden.ts 里每位客户的说明手写
  const FAILED: Record<string, { ineligible: string; blocked: string }> = {
    PensionWeek: { ineligible: 'R-12.1 50 周岁', blocked: 'WealthSuitabilityPolicy.1 1 级' },
    PensionAccountGift: { ineligible: 'R-13.2 0 笔', blocked: 'WealthContactPolicy.1 2 次' },
    IdleCashToWealth: { ineligible: 'R-14.1 99,999.99 元', blocked: 'CampaignContactPolicy.1 谢绝营销' },
    WealthMaturityRenewal: { ineligible: 'R-15.1 0 笔', blocked: 'WealthSuitabilityPolicy.2 1 年' },
    AffluentWealthInvite: { ineligible: 'R-16.1 490,000 元', blocked: 'WealthSuitabilityPolicy.1 2 级' },
    FundAutoInvest: { ineligible: 'R-17.2 1 笔', blocked: 'WealthSuitabilityPolicy.1 2 级' },
    FundTopUp: { ineligible: 'R-18.2 1 笔，最近一笔 89 天前交易', blocked: 'WealthContactPolicy.1 2 次' },
    LargeCertificate: { ineligible: 'R-19.1 199,999.99 元', blocked: 'DepositContactPolicy.1 3 次' },
    TimeDepositRenewal: { ineligible: 'R-20.1 0 笔', blocked: 'CampaignContactPolicy.1 谢绝营销' },
    PayrollTimeDeposit: { ineligible: 'R-21.2 1 笔', blocked: 'DepositContactPolicy.1 3 次' },
    NewCustomerDeposit: { ineligible: 'R-22.1 90 天', blocked: 'CampaignContactPolicy.1 谢绝营销' },
    SeniorDepositCare: { ineligible: 'R-23.1 年龄 50 周岁；风险等级 2 级', blocked: 'DepositContactPolicy.1 3 次' },
    FirstCardOffer: { ineligible: 'R-24.1 1 笔', blocked: 'CardSuitabilityPolicy.2 61 周岁' },
    CardInstallment: { ineligible: 'R-25.2 3,000 元', blocked: 'CampaignContactPolicy.1 谢绝营销' },
    CardReactivation: { ineligible: 'R-26.2 1 笔', blocked: 'CardContactPolicy.1 2 次' },
    PlatinumUpgrade: { ineligible: 'R-27.2 100,000 元', blocked: 'CardSuitabilityPolicy.2 61 周岁' },
    FrequentSpenderCashback: { ineligible: 'R-28.1 4 笔', blocked: 'CampaignContactPolicy.1 谢绝营销' },
    PayrollBenefits: { ineligible: 'R-29.2 364 天', blocked: 'CampaignContactPolicy.1 谢绝营销' },
    WealthCheckup: { ineligible: 'R-30.2 1 次', blocked: 'CampaignContactPolicy.1 谢绝营销' },
    DormantWakeup: { ineligible: 'R-31.2 1 笔，最近一笔 179 天前交易', blocked: 'CampaignContactPolicy.1 谢绝营销' },
  };
  test.each(CAMPAIGNS)('%s：能联系的逐条满足；其余的指得出是哪一条没过，是不适合还是不能联系', async (campaign) => {
    for (const c of golden.filter((g) => g.focus?.campaign === campaign)) {
      const { suitable, contactable, conditions } = await explain(db, String(c.id), campaign, stack);
      const { outcome } = c.focus!;
      const failed = conditions.filter((k) => k.status !== 'met');
      const wanted = outcome === 'suitable' ? [] : [FAILED[campaign]![outcome]];
      expect(failed.map((k) => `${k.id} ${k.shown ?? '缺数据'}`), c.note).toEqual(wanted);
      const layers = wanted.map((w) => (outcome === 'ineligible' ? 'eligibility' : w.includes('Suitability') ? 'policy' : 'contact'));
      expect(failed.map((k) => k.layer), c.note).toEqual(layers);
      expect({ suitable, contactable }, c.note).toEqual({ suitable: layers.every((l) => l === 'contact'), contactable: outcome === 'suitable' });
    }
  });
});

// 规则和独立查询相同，已经在上面逐个活动比过
describe('一致性', () => {
  test('抽 1,000 位客户，在线评估和批量的结果相同', async () => {
    const { rows } = await db.query<{ customer_id: string; campaigns: string[] }>(
      `SELECT customer_id, array_remove(array_agg(campaign), NULL) AS campaigns
       FROM (SELECT customer_id FROM customer ORDER BY hashint8extended(customer_id, 1) LIMIT 1000) c
       LEFT JOIN app.match m USING (customer_id) WHERE m.run_id = $1 OR m.run_id IS NULL GROUP BY 1`, [batch.runId],
    );
    expect(rows).toHaveLength(1000);
    const online = await inParallel(rows, async (r) => (await campaignsFor(run, r.customer_id, 'contactableFor')).sort());
    expect(online).toEqual(rows.map((r) => r.campaigns.sort()));
  });

  test('抽 1,000 位客户，在线评估说适合的，和手写 SQL 相同', async () => {
    const { rows } = await db.query<{ customer_id: string; campaigns: string[] }>(
      `SELECT customer_id, array_remove(ARRAY[${CAMPAIGNS.map((k) => `CASE WHEN ${suitableSql(k)} THEN '${k}' END`).join(', ')}], NULL) AS campaigns
       FROM (SELECT * FROM customer ORDER BY hashint8extended(customer_id, 1) LIMIT 1000) c`, [AS_OF],
    );
    const online = await inParallel(rows, async (r) => (await campaignsFor(run, r.customer_id, 'suitableFor')).sort());
    expect(online).toEqual(rows.map((r) => r.campaigns.sort()));
  });

  test('证据里适合的、能联系的，和规则判定的一样', async () => {
    const byCampaign = await matches(batch.runId);
    const suitable = new Map(await inParallel(CAMPAIGNS, async (k) => [k, new Set(await inferred('suitableFor', k))] as const));
    const { rows } = await db.query<{ customer_id: string }>('SELECT customer_id FROM customer ORDER BY hashint8extended(customer_id, 2) LIMIT 40');
    const pairs = CAMPAIGNS.flatMap((campaign) => {
      const ids = new Set([...golden.map((c) => String(c.id)), ...rows.map((r) => r.customer_id), ...byCampaign.get(campaign)!.slice(0, 40)]);
      return [...ids].map((id) => ({ id, campaign }));
    });
    const judged = await inParallel(pairs, ({ id, campaign }) => evidence(run, id, campaign));
    const wrong = pairs.filter(({ id, campaign }, i) =>
      judged[i]!.suitable !== suitable.get(campaign)!.has(id) || judged[i]!.contactable !== byCampaign.get(campaign)!.includes(id));
    expect(wrong).toEqual([]);
  });
});

test('一条查询在数据库里报错，后面的查询不受牵连', async () => {
  // 折不出合法日期的门槛，生成前的检查会拦住，这里绕过去
  const bad = 'SELECT ?c WHERE { ?c a :Customer ; :birthDate ?b . FILTER(?b <= "-7971-12-28"^^xsd:date) }';
  await expect(select(run.endpoint, bad)).rejects.toThrow('HTTP 500');
  for (let i = 0; i < 60; i++) expect(await campaignsFor(run, '900000111', 'contactableFor')).toHaveLength(3);
});

describe('限时试跑', () => {
  const running = async () => (await db.query("SELECT application_name, query FROM pg_stat_activity WHERE application_name IN ('ontop-test', 'ontop-trial-test') AND state = 'active'")).rows;

  test('跑不完的停掉，接着跑后面的，一次报全；数据库里的那条也停了，引擎照常答', async () => {
    const directory = join(stack.releases, 'slow');
    mkdirSync(directory, { recursive: true });
    const write = (name: string, where: string) => writeFileSync(join(directory, `${name}.match.rq`), `SELECT DISTINCT ?c WHERE { ?c a :Customer . ${where} }`);
    // 三份客户两两相乘，几个小时也跑不完
    for (const name of ['Slow', 'Slower']) write(name, '?d a :Customer . ?e a :Customer . ?c :birthDate ?x . ?d :birthDate ?y . ?e :birthDate ?z . FILTER(?x > ?y && ?y > ?z && ?z > ?x)');
    write('Quick', '');
    const campaigns = ['Slow', 'Quick', 'Slower'].map((name) => ({ name, label: `${name}活动`, definedIn: `rules/campaigns/${name}.yaml` }));
    await db.query('BEGIN'); // 存发布时也在事务里
    const problems = await slowCampaigns(db, stack.ontop, { directory, relation: 'contactableFor' }, campaigns, 1_000);
    await db.query('COMMIT');
    expect(problems.map((p) => [p.file, p.message.split('。')[0]])).toEqual([
      ['rules/campaigns/Slow.yaml', expect.stringMatching(/^Slow活动（Slow）独立查询跑了 1\.\d 秒还没有跑完，最多 1 秒$/)],
      ['rules/campaigns/Slower.yaml', expect.stringMatching(/^Slower活动（Slower）独立查询跑了 1\.\d 秒还没有跑完，最多 1 秒$/)],
    ]);
    await expect.poll(running, { timeout: 2_000 }).toEqual([]);
    expect(await campaignsFor(run, '900000111', 'contactableFor')).toHaveLength(3);
  });

  test('查询自己出错的不当成慢，照旧抛出', async () => {
    const directory = join(stack.releases, 'wrong');
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, 'Wrong.match.rq'), 'SELECT 写错了');
    await expect(slowCampaigns(db, stack.ontop, { directory, relation: 'contactableFor' }, [{ name: 'Wrong', label: '写错的', definedIn: '' }], 10_000)).rejects.toThrow('SPARQL 查询失败');
  });

  test('在命令行里存也要试跑：超过时限的存不了，不留下发布、文件和进程，正在运行的不受影响；内容相同的不用再跑', async () => {
    const { files } = (await db.query<{ files: Record<string, string> }>('SELECT files FROM app.rule_release WHERE release_id = $1', [releaseId])).rows[0]!;
    const path = 'rules/segments/affluent.yaml';
    const changed = { ...files, [path]: files[path]!.replace('value: 500000', 'value: 600000') };
    const error = await createRelease(db, SIGNED, stack, changed, 1).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RuleProblems);
    expect((error as RuleProblems).problems).toHaveLength(CAMPAIGNS.length);
    expect((error as RuleProblems).message).toMatch(/^rules\/campaigns\/platinum_upgrade\.yaml  when  白金卡升级（PlatinumUpgrade）照规则圈人跑了 \d+\.\d 秒还没有跑完，最多 0\.001 秒/m);
    const { rows } = await db.query<{ id: number }>('SELECT release_id AS id FROM app.rule_release');
    expect(rows).toEqual([{ id: releaseId }]);
    expect(readdirSync(stack.releases).filter((name) => /^\d+$/.test(name))).toEqual([String(releaseId)]);
    expect([await running(), await isUp(stack.trial), await isUp(stack.ontop)]).toEqual([[], false, true]);
    expect(await createRelease(db, SIGNED, stack, files, 1)).toEqual({ id: releaseId, isNew: false });
  });
});

describe('推荐', () => {
  test('按优先级排，同一个互斥组只留一个，每个都带证据', async () => {
    const { asOf, release, items, suppressed } = await recommend(db, '900000111', 3, stack);
    expect({ asOf, release }).toEqual({ asOf: AS_OF, release: releaseId });
    expect(items.map((i) => [i.rank, i.campaign, i.contactable])).toEqual([[1, 'PensionWeek', true]]);
    expect(items[0]!.conditions[1]).toEqual({
      id: 'R-12.2', layer: 'eligibility', text: '属于临期定存客户（持有 0 至 30 天内到期的定期存款）', status: 'met',
      shown: '1 笔，最近一笔 10 天后到期', source: 'campaign_docs/pension_week.md 二、目标客群',
    });
    expect(suppressed).toEqual([
      { campaign: 'TimeDepositRenewal', label: '定期到期续存礼', reason: 'exclusive_group', by: 'PensionWeek' },
      { campaign: 'SeniorDepositCare', label: '长辈存款关怀', reason: 'not_alongside', by: 'PensionWeek' },
    ]);
    expect((await recommend(db, '900000121', 3, stack)).items.map((i) => [i.rank, i.campaign])).toEqual([[1, 'PensionAccountGift'], [2, 'PayrollTimeDeposit'], [3, 'FirstCardOffer']]);
  });

  test('只取一个时，其余的说明是名额满了', async () => {
    const { items, suppressed } = await recommend(db, '900000121', 1, stack);
    expect(items.map((i) => i.campaign)).toEqual(['PensionAccountGift']);
    expect(suppressed.map((s) => [s.campaign, s.reason])).toEqual([['PayrollTimeDeposit', 'top_n'], ['FirstCardOffer', 'top_n']]);
  });

  test('没有这位客户时什么都不推；客户号不是数字、活动不存在时报错', async () => {
    expect((await recommend(db, '1234567890', 3, stack)).items).toEqual([]);
    await expect(recommend(db, '1> :suitableFor ?k } #', 3, stack)).rejects.toThrow('客户号只能是数字');
    await expect(explain(db, '1', 'NoSuchCampaign', stack)).rejects.toThrow('没有活动 NoSuchCampaign');
  });
});

describe('规则体检', () => {
  test('圈不到人、圈了全部、人群相同、同组重叠，各报各的', async () => {
    const counts = { Everybody: 20_000 + golden.length, Nobody: 0, RivalA: 10, RivalB: 16, TwinA: 3, TwinB: 3 };
    const { rows } = await db.query<{ run_id: number }>(
      "INSERT INTO app.batch_run (release_id, as_of, started_at, finished_at, counts, checksum) VALUES ($1, '2000-01-01', now(), now(), $2, '') RETURNING run_id",
      [releaseId, counts],
    );
    const runId = rows[0]!.run_id;
    const put = (campaign: string, where: string) =>
      db.query(`INSERT INTO app.match SELECT $1, $2, customer_id, 'R-1', 1 FROM customer WHERE ${where}`, [runId, campaign]);
    await put('Everybody', 'true');
    await put('RivalA', 'customer_id BETWEEN 1 AND 10');
    await put('RivalB', 'customer_id BETWEEN 5 AND 20');
    await put('TwinA', 'customer_id BETWEEN 101 AND 103');
    await put('TwinB', 'customer_id BETWEEN 101 AND 103');
    const campaigns = Object.keys(counts).map((campaign) => ({ campaign, exclusiveGroup: campaign.startsWith('Rival') ? 'rivals' : null }));
    expect(await checkHealth(db, runId, campaigns)).toEqual([
      { kind: 'everybody', campaigns: ['Everybody'], customers: counts.Everybody },
      { kind: 'nobody', campaigns: ['Nobody'], customers: 0 },
      { kind: 'overlap', campaigns: ['RivalA', 'RivalB'], customers: 6 },
      { kind: 'identical', campaigns: ['TwinA', 'TwinB'], customers: 3 },
    ]);
    await db.query('DELETE FROM app.match WHERE run_id = $1', [runId]);
    await db.query('DELETE FROM app.batch_run WHERE run_id = $1', [runId]);
  });
});

// 下面的测试会切换发布和基准日，按先后跑，跑完回到最初的状态
describe('发布和切换', () => {
  const savedFiles = async () =>
    (await db.query<{ files: Record<string, string> }>('SELECT files FROM app.rule_release WHERE release_id = $1', [releaseId])).rows[0]!.files;
  /** 存一个改过的发布，不经过检查。 */
  async function saveRelease(name: string, change: (files: Record<string, string>) => void): Promise<number> {
    const files = await savedFiles();
    change(files);
    const { rows } = await db.query<{ release_id: number }>('INSERT INTO app.rule_release (content_hash, files) VALUES ($1, $2) RETURNING release_id', [name, files]);
    return rows[0]!.release_id;
  }
  const replace = (files: Record<string, string>, path: string, from: string, to: string) => {
    expect(files[path]).toContain(from);
    files[path] = files[path]!.replace(from, () => to);
  };

  test('工作目录没有变化时，不新建发布', async () => {
    expect(await createRelease(db, SIGNED, stack)).toEqual({ id: releaseId, isNew: false });
  });

  test('发布记着经办和复核；两个同名或者缺一个，都不给发布', async () => {
    expect((await db.query('SELECT created_by, reviewed_by FROM app.rule_release')).rows).toEqual([{ created_by: '经办人', reviewed_by: '复核人' }]);
    await expect(createRelease(db, { createdBy: '经办人', reviewedBy: ' 经办人 ' }, stack)).rejects.toThrow('经办和复核不能是同一个人');
    await expect(createRelease(db, { createdBy: '经办人', reviewedBy: ' ' }, stack)).rejects.toThrow('发布要写明经办和复核');
    await expect(createRelease(db, { createdBy: '', reviewedBy: '复核人' }, stack)).rejects.toThrow('发布要写明经办和复核');
  });

  test('口径里直接写着汇总的，不给发布', async () => {
    const files = await savedFiles();
    replace(files, 'rules/policies/deposit_campaign.yaml', '{function: connected_calls, with: {days: 30}, op: ">=", value: 3}',
      'count: {link: hasContact, where: {all: [{path: channel, op: "=", value: phone}, {path: connected, op: "=", value: true}, {path: daysSinceContact, op: "<", value: 30}]}, op: ">=", value: 3}');
    await expect(createRelease(db, SIGNED, stack, files)).rejects.toThrow('汇总要引用函数，写成 {function: connected_calls, with: {days: 30}, op: ">=", value: 3}');
  });

  test('策略没有写明属于哪一层的，不给发布', async () => {
    const files = await savedFiles();
    replace(files, 'rules/policies/deposit_campaign.yaml', 'layer: contact\n', '');
    await expect(createRelease(db, SIGNED, stack, files)).rejects.toThrow('rules/policies/deposit_campaign.yaml:1  layer  策略要写明属于哪一层');
  });

  test('同一个发布和基准日再跑一次，校验和相同，运行记录只有一条', async () => {
    expect(batch.previous).toBe(null);
    expect(await runBatch(db, stack)).toEqual({ ...batch, previous: { checksum: batch.checksum, actionsSince: 0 } });
    expect((await db.query('SELECT FROM app.batch_run')).rowCount).toBe(1);
  });

  test('口径有错的发布切不过去，原来的照常工作', async () => {
    const broken = await saveRelease('broken', (files) => replace(files, 'rules/campaigns/pension_week.yaml', 'path: age', 'path: ageing'));
    const error = await activate(db, broken, AS_OF, stack).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RuleProblems);
    expect((error as RuleProblems).message).toBe('rules/campaigns/pension_week.yaml:8  when.all[0].path  本体里没有属性 ageing');
    expect(await currentRun(db)).toEqual({ releaseId, asOf: AS_OF });
    expect((await explain(db, '900000111', 'PensionWeek', stack)).suitable).toBe(true);
  });

  test('引擎起不来的发布也切不过去，换回原来的', async () => {
    const broken = await saveRelease('unstartable', (files) => replace(files, 'ontology/mapping.ttl', '"birth_date"', '"no_such_column"'));
    await expect(activate(db, broken, AS_OF, stack)).rejects.toThrow(/ontop-test 没有启动成功[\s\S]*no_such_column/);
    expect(await currentRun(db)).toEqual({ releaseId, asOf: AS_OF });
    expect((await explain(db, '900000111', 'PensionWeek', stack)).suitable).toBe(true);
  });

  test('换基准日：切换期间的请求等到切换完再答；过了生效期的活动不再圈人，说得出原因', async () => {
    const asOf = '2027-01-01';
    const other = await connect(db.database);
    const switching = activate(other, releaseId, asOf, stack);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const during = await recommend(db, '900000111', 3, stack);
    expect(during.asOf).toBe(asOf);
    await switching;
    await other.end();

    const { counts, checksum } = await runBatch(db, stack);
    expect(checksum).not.toBe(batch.checksum);
    expect(CAMPAIGNS.filter((c) => !(c in counts)).sort()).toEqual(['FrequentSpenderCashback', 'PayrollBenefits']);
    for (const campaign of Object.keys(counts)) expect(counts[campaign], campaign).toBe((await expected(campaign, asOf)).length);
    const { suitable, conditions } = await explain(db, '900000271', 'FrequentSpenderCashback', stack);
    expect(suitable).toBe(false);
    expect(conditions[0]).toMatchObject({ text: '口径在 2026-12-01 至 2026-12-31 生效', status: 'not_met', shown: '基准日 2027-01-01' });
  });

  test('以前的发布没有函数，汇总直接写在口径里：照样切得过去，圈出的人相同', async () => {
    const older = await saveRelease('older', (files) => {
      const { campaigns, segments, policies } = parseRules(files);
      for (const { file, rule } of [...campaigns, ...segments, ...policies]) files[file] = stringify({ ...rule, order: undefined }); // 也没有名单的排法
      for (const path of Object.keys(files)) if (path.startsWith('functions/')) delete files[path];
      expect(files['rules/policies/wealth_campaign.yaml']).toContain('link: hasContact');
    });
    await activate(db, older, AS_OF, stack);
    expect(await runBatch(db, stack)).toMatchObject({ counts: batch.counts, checksum: batch.checksum });
  });

  test('以前的发布策略没有分层，本体里也没有能联系：照样切得过去，圈出的人相同，适合就是能联系', async () => {
    const older = await saveRelease('unlayered', (files) => {
      const { policies } = parseRules(files);
      const { WealthContactPolicy: wealth, CardContactPolicy: card, ...others } = Object.fromEntries(policies.map((p) => [p.rule.policy, p]));
      // 适合的那条并进频控的那条，写在前面，就是拆开之前的样子
      for (const [into, from] of [[wealth!, others.WealthSuitabilityPolicy!], [card!, others.CardSuitabilityPolicy!]] as const) {
        into.rule.unless = { any: [...(from.rule.unless as { any: [] }).any, ...(into.rule.unless as { any: [] }).any] };
        delete files[from.file];
      }
      for (const { file, rule: { layer: _, waived_by: __, ...rule } } of [wealth!, card!, others.DepositContactPolicy!, others.CampaignContactPolicy!]) files[file] = stringify(rule);
      for (const [path, block] of [['ontology/campaigns.ttl', /^:(Wealth|Card)SuitabilityPolicy [^]*?" \.\n/gm], ['ontology/bank.ttl', /^:contactableFor [^]*?@zh \.\n/gm]] as const) {
        expect(files[path]).toMatch(block);
        files[path] = files[path]!.replace(block, '');
      }
    });
    await activate(db, older, AS_OF, stack);
    expect(await runBatch(db, stack)).toMatchObject({ counts: batch.counts, checksum: batch.checksum });

    const then = await activeRun(db, stack);
    expect(new Set(then.campaigns.flatMap((c) => c.conditions.map((k) => k.layer)))).toEqual(new Set(['eligibility', 'policy']));
    const { conditions } = then.campaigns.find((c) => c.campaign === 'PensionWeek')!;
    expect(conditions.map((k) => `${k.id} ${k.text}`).slice(2)).toEqual([
      'CampaignContactPolicy.1 未谢绝营销', 'CampaignContactPolicy.2 近 90 天内没有对这个活动的采纳或婉拒', 'CampaignContactPolicy.3 年龄不低于 18 周岁',
      'WealthContactPolicy.1 风险等级不低于 2 级', 'WealthContactPolicy.2 距测评年数低于 1 年', 'WealthContactPolicy.3 年龄不低于 18 周岁', 'WealthContactPolicy.4 近 30 天内接通的电话触达少于 2 次',
    ]);
    for (const id of ['900000002', '900000111']) {
      const [suitable, contactable] = await Promise.all((['suitableFor', 'contactableFor'] as const).map(async (relation) => (await campaignsFor(then, id, relation)).sort()));
      expect(suitable).toEqual(contactable);
      expect(suitable).toEqual(id === '900000002' ? [] : ['PensionWeek', 'SeniorDepositCare', 'TimeDepositRenewal']);
    }
    expect(await explain(db, '900000002', 'PensionWeek', stack)).toMatchObject({ suitable: false, contactable: false });
  });

  test('换成改过的发布，口径和活动事实一起变；换回原来的，结果和最初相同', async () => {
    const changed = await saveRelease('changed', (files) => {
      replace(files, 'rules/campaigns/pension_week.yaml', 'value: 55', 'value: 60');
      replace(files, 'ontology/campaigns.ttl', '"养老理财体验周"@zh', '"养老理财体验月"@zh');
    });
    await activate(db, changed, AS_OF, stack);
    const after = await runBatch(db, stack);
    expect(after.counts.PensionWeek).toBeLessThan(batch.counts.PensionWeek!);
    expect({ ...after.counts, PensionWeek: 0 }).toEqual({ ...batch.counts, PensionWeek: 0 });
    expect(await explain(db, '900000007', 'PensionWeek', stack)).toMatchObject({ label: '养老理财体验月', suitable: false });
    expect((await loadSemantics(stack.fuseki.endpoint)).campaigns.find((c) => c.name === 'PensionWeek')!.label).toBe('养老理财体验月');

    await activate(db, releaseId, AS_OF, stack);
    expect(await runBatch(db, stack)).toEqual({ ...batch, previous: { checksum: batch.checksum, actionsSince: 0 } });
  });
});

// 平年 2 月底、闰日、3 月 1 日最容易算错年龄和月份。这些日子大多数活动不在生效期，所以比的是独立查询和证据
describe('别的基准日', () => {
  test.each(['2027-02-28', '2027-03-01', '2028-02-29'])('%s：独立查询和手写 SQL 相同，黄金客户的证据符合预期', async (asOf) => {
    await generateData(db, { customers: 5_000, seed: 3, asOf });
    const semantics = await loadSemantics(stack.fuseki.endpoint);
    const { files: sources } = (await db.query<{ files: Record<string, string> }>('SELECT files FROM app.rule_release WHERE release_id = $1', [releaseId])).rows[0]!;
    const { campaigns, files } = generateRules(compileRules(parseRules(sources), semantics), semantics.vocabulary.enumValues, asOf);
    const directory = join(stack.releases, asOf);
    mkdirSync(directory, { recursive: true });
    for (const [name, content] of Object.entries(files)) writeFileSync(join(directory, name), content);

    for (const campaign of CAMPAIGNS) for (const { layer, query, sql } of LAYERS) {
      expectSameCustomers(await independent(directory, `${campaign}.${query}`), await expected(campaign, asOf, sql), `${campaign} ${layer}`);
    }
    const always: ActiveRun = { ...run, asOf, directory, campaigns: campaigns.map((c) => ({ ...c, inEffect: true })) };
    const pairs = goldenCustomers(asOf).flatMap((c) => CAMPAIGNS.map((campaign) => ({ c, campaign })));
    const contactable = await inParallel(pairs, async ({ c, campaign }) => (await evidence(always, String(c.id), campaign)).contactable);
    expect(pairs.filter(({ c, campaign }, i) => contactable[i] !== c.suitable.includes(campaign)).map(({ c, campaign }) => `${c.id} ${campaign} ${c.note}`)).toEqual([]);
  });
});
