// 在页面上改定义走一遍：打开、边改边检查、存下、和候选一起写进文件、存成发布。用自己的一套进程、临时库和临时的工作目录。
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Hono } from 'hono';
import type { Client, Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { CheckedDefinition, Editable, Extracted, NewDefinition, TermFields, WritePlan, WrittenFiles } from '../../src/api.ts';
import { BUILD_DIR, ROOT } from '../../src/config.ts';
import { openPool } from '../../src/db/client.ts';
import { stackOn, stopJava } from '../../src/engine/processes.ts';
import { activate, activeRun, createRelease, workingFiles } from '../../src/engine/release.ts';
import type { DocumentRecord } from '../../src/extract/candidate.ts';
import { saveCandidates } from '../../src/extract/store.ts';
import { platform } from '../../src/platform/platform.ts';
import { Rejected } from '../../src/rejected.ts';
import { changeRoutes } from '../../src/server/changes.ts';
import { extractionRoutes } from '../../src/server/extraction.ts';
import { temporaryDatabase } from './helpers.ts';

const AS_OF = '2026-12-28';
const LIN = '1001'; // 名单里编的一位，林晓
const PORTS = { fuseki: 33083, ontop: 38123, checker: 33084, trial: 38120 };
const stack = stackOn('-changes-test', PORTS, join(BUILD_DIR, 'changes-test-releases'));
/** 临时的工作目录，照仓库里的抄一份。 */
const root = join(BUILD_DIR, 'changes-test-root');
const [BANK, SHAPES, AFFLUENT, PAYROLL, AVERAGE] = ['ontology/bank.ttl', 'ontology/shapes.ttl', 'rules/segments/affluent.yaml', 'rules/segments/payroll.yaml', 'functions/average_assets.yaml'];
let db: Client;
let drop: () => Promise<void>;
let pool: Pool;
let app: Hono;
let original: Record<string, string>;

const appOn = (on: typeof stack) => new Hono().onError((e, c) => (e instanceof Rejected ? c.json({ error: e.message }, e.status) : c.json({ error: String(e) }, 500)))
  .route('/api/changes', changeRoutes(pool, on, root)).route('/api/extraction', extractionRoutes(pool, on, root));

beforeAll(async () => {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  for (const directory of ['ontology', 'rules', 'functions', 'actions', 'campaign_docs']) cpSync(join(ROOT, directory), join(root, directory), { recursive: true });
  original = workingFiles(root);
  ({ db, drop } = await temporaryDatabase('changes_test', { customers: 2_000, seed: 7, asOf: AS_OF }));
  await activate(db, (await createRelease(db, { createdBy: '经办人', reviewedBy: '复核人' }, stack)).id, AS_OF, stack);
  pool = openPool('changes_test');
  app = appOn(stack);
});
afterAll(async () => {
  await Promise.all([stack.fuseki, stack.ontop, stack.checker, stack.trial].map(stopJava));
  await pool.end();
  await drop();
  for (const directory of [root, stack.releases]) rmSync(directory, { recursive: true, force: true });
});
beforeEach(async () => {
  await db.query('DELETE FROM app.change');
  await db.query('DELETE FROM app.candidate');
  for (const [file, text] of Object.entries(original)) writeFileSync(join(root, file), text);
});

type Refused = { error: string };
async function request<T>(path: string, body?: object, to = app): Promise<{ status: number; body: T }> {
  const res = await to.request(`/api${path}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
  return { status: res.status, body: await res.json() as T };
}
const at = (target: string) => `/changes/${encodeURIComponent(target)}`;
const open = async (target: string) => (await request<Editable>(at(target))).body;
const fieldsOf = async (target: string) => ((await open(target)).definition as { fields: TermFields }).fields;
const check = async (target: string, definition: NewDefinition) => (await request<CheckedDefinition>(`${at(target)}/check`, { definition })).body;
const save = <T = Editable>(target: string, definition: NewDefinition | null) => request<T>(at(target), { operator_id: LIN, definition });
/** 填表改几项。 */
const fill = async <T = Editable>(target: string, own: Partial<TermFields>) => save<T>(target, { fields: { ...await fieldsOf(target), ...own } });
const plan = async () => (await request<WritePlan>('/extraction/plan', { operator_id: LIN })).body;
const write = <T = WrittenFiles>(token: string) => request<T>('/extraction/write', { operator_id: LIN, token });
const pending = async () => (await request<Extracted>('/extraction')).body.changes;
/** 改一个文件里的一处，像是别人改的。 */
const meddle = (file: string, from: string, to: string) => {
  expect(original[file]).toContain(from);
  writeFileSync(join(root, file), original[file]!.replace(from, () => to));
};

describe('打开和检查', () => {
  test('能改的项照文件里的填着，能选的上级不含自己和下级', async () => {
    expect(await open('riskLevel')).toMatchObject({ title: '风险等级', parents: [], drift: [], change: null, read_only: null, definition: { fields: { unit: '级', limits: { required: false, range: { min: 1, max: 5 } } } } });
    const { parents } = await open('TimeDeposit');
    expect(parents.map((p) => p.name)).toEqual(expect.arrayContaining(['Product', 'CreditCard']));
    for (const name of ['TimeDeposit', 'Customer', 'AffluentCustomer']) expect(parents.map((p) => p.name)).not.toContain(name);
    expect((await open('Customer')).parents).toEqual([]);
    expect(await open(AFFLUENT)).toMatchObject({ title: '财富客户的口径', definition: { text: original[AFFLUENT] } });
  });

  test('不能在页面上改的打不开', async () => {
    for (const target of ['nothing', 'productDisclosure', 'PensionWeek', 'rules/campaigns/pension_week.yaml', '../package.json', BANK]) expect((await request(at(target))).status, target).toBe(404);
  });

  test('填得不对的存不了，说得出为什么', async () => {
    for (const [target, own, why] of [
      ['Holding', { label: ' ' }, '没有写中文名'], ['Holding', { synonyms: ['甲', '甲'] }, '写重'], ['TimeDeposit', { parent: 'Customer' }, '不能挂'], ['Product', { parent: 'TimeDeposit' }, '不能挂'],
      ['riskLevel', { limits: { required: false, range: { min: 6, max: 5 } } }, '最小值大于最大值'], ['riskLevel', { limits: { required: false, range: { min: 1.5, max: 5 } } }, '整数'],
      ['riskLevel', { parent: 'Customer' }, '对不上'], ['riskLevel', {}, '一样'],
    ] as [string, Partial<TermFields>, string][]) {
      const { status, body } = await fill<Refused>(target, own);
      expect([status, body.error], target).toEqual([400, expect.stringContaining(why)]);
    }
    expect((await save(AFFLUENT, { fields: { label: 'x', synonyms: [], comment: null } })).status).toBe(400);
    expect(await pending()).toEqual([]);
  });

  test('原文错在哪一行说得出来，版本号由程序写', async () => {
    const text = original[AFFLUENT]!;
    const line = (words: string) => text.split('\n').findIndex((l) => l.includes(words)) + 1;
    expect(await check(AFFLUENT, { text: text.replace('average_assets', 'nothing') })).toMatchObject({ refused: expect.any(String), problems: [{ file: AFFLUENT, line: line('average_assets'), message: expect.stringContaining('nothing') }] });
    expect(await check(AFFLUENT, { text: text.replace('  all:', '  all: [') })).toMatchObject({ refused: expect.any(String), problems: expect.arrayContaining([expect.objectContaining({ file: AFFLUENT, line: expect.any(Number) })]) });
    expect(await check(AFFLUENT, { text: text.replace('segment: AffluentCustomer', 'segment: RichCustomer') })).toMatchObject({ refused: '英文名不能改', problems: [{ line: line('segment:') }] });
    expect((await save<Refused>(AFFLUENT, { text: text.replace('average_assets', 'nothing') })).body.error).toContain(`第 ${line('average_assets')} 行`);

    const { refused, files } = await check(AFFLUENT, { text: text.replace('500000', '600000').replace('version: 1', 'version: 9') });
    expect(refused).toBeNull();
    expect(files[0]!.hunks.flatMap((h) => h.added)).toEqual(['version: 2', expect.stringContaining('600000')]);
    // 只加注释，条件没有变，版本号不动
    expect((await check(AFFLUENT, { text: `# 说明\n${text}` })).files[0]!.hunks.flatMap((h) => h.added)).toEqual(['# 说明']);
  });

  test('改函数时，用到它的别的文件错了也说，但不拦着存', async () => {
    const text = original[AVERAGE]!.replaceAll('months', 'span');
    const { refused, problems } = await check(AVERAGE, { text });
    expect(refused).toBeNull();
    expect(problems.map((p) => p.file)).toContain(AFFLUENT);
    expect((await save(AVERAGE, { text })).status).toBe(200);
    expect((await plan()).problems.join()).toContain(AFFLUENT);
  });
});

describe('挪门槛，看过就写', () => {
  const writeNow = <T = WrittenFiles>(target: string, definition: NewDefinition, token: string) => request<T>(`${at(target)}/write`, { operator_id: LIN, definition, token });
  const rows = async () => (await db.query<{ target: string; written: boolean }>('SELECT target, written_at IS NOT NULL AS written FROM app.change ORDER BY change_id')).rows;
  /** 改完的两个文件应当是什么样子：只有这三处不同。 */
  const at60 = () => ({
    [AFFLUENT]: original[AFFLUENT]!.replace('value: 500000', 'value: 600000').replace('version: 1', 'version: 2'), [BANK]: original[BANK]!.replace('平均不低于 50 万元。', '平均不低于 60 万元。'),
  });

  test('会写的只有数、版本和说明里的说法', async () => {
    const { refused, files, problems, token } = await check(AFFLUENT, { gate: 600_000 });
    expect([refused, problems, token]).toEqual([null, [], expect.stringMatching(/./)]);
    expect(files.map((f) => [f.file, f.hunks.flatMap((h) => h.added)])).toEqual([
      [AFFLUENT, ['version: 2', expect.stringMatching(/average_assets.*value: 600000\}$/)]], [BANK, [expect.stringContaining('平均不低于 60 万元。')]],
    ]);
    expect(workingFiles(root)).toEqual(original);
  });

  test('数不对、没有变、没有门槛的，说得出为什么', async () => {
    for (const [gate, why] of [[0, '大于 0'], [-500_000, '大于 0'], [500_000, '一样']] as const) {
      expect((await check(AFFLUENT, { gate })).refused, String(gate)).toContain(why);
      expect((await save<Refused>(AFFLUENT, { gate })), String(gate)).toEqual({ status: 400, body: { error: expect.stringContaining(why) } });
    }
    expect((await check(PAYROLL, { gate: 3 })).refused).toContain('不是挪一个数');
    for (const target of [AVERAGE, 'riskLevel']) expect((await request(`${at(target)}/check`, { definition: { gate: 3 } })).status, target).toBe(400);
    expect((await request(`${at(AFFLUENT)}/check`, { definition: { gate: null } })).status).toBe(400);
  });

  test('说明里没有说到、或者说到不止一次的，不动说明', async () => {
    for (const comment of ['资产多的客户。', '平均不低于 50 万元，差一点到 50 万元的不算。', '平均不低于 150 万元。']) {
      meddle(BANK, '近 3 个整月的月日均资产，平均不低于 50 万元。', comment);
      expect((await check(AFFLUENT, { gate: 600_000 })).files.map((f) => f.file), comment).toEqual([AFFLUENT]);
    }
  });

  test('点了就写，别的字符一个不变；等着写的别的改动还等着', async () => {
    await fill('Holding', { label: '持有的产品' });
    await save(AFFLUENT, { gate: 700_000 }); // 同一个客群存着待写的，以这一次为准
    const { token } = await check(AFFLUENT, { gate: 600_000 });
    expect(await writeNow(AFFLUENT, { gate: 600_000 }, token)).toEqual({ status: 200, body: { files: expect.arrayContaining([AFFLUENT, BANK]) } });
    expect(workingFiles(root)).toEqual({ ...original, ...at60() });
    expect(await rows()).toEqual([{ target: 'Holding', written: false }, { target: AFFLUENT, written: true }]);
    expect((await pending()).map((c) => [c.target, c.stale])).toEqual([['Holding', false]]);
    // 再挪回去，和发布里的一样，版本号也回去
    const back = await check(AFFLUENT, { gate: 500_000 });
    expect((await writeNow(AFFLUENT, { gate: 500_000 }, back.token)).status).toBe(200);
    expect(workingFiles(root)).toEqual(original);
  });

  test('看过以后文件变了、换了一个数，对不上，不写', async () => {
    const { token } = await check(AFFLUENT, { gate: 600_000 });
    expect((await writeNow(AFFLUENT, { gate: 610_000 }, token)).status).toBe(409);
    expect((await writeNow(AFFLUENT, { gate: 600_000 }, '')).status).toBe(409);
    meddle(SHAPES, 'sh:maxInclusive 5', 'sh:maxInclusive 6');
    const changed = workingFiles(root);
    expect(await writeNow<Refused>(AFFLUENT, { gate: 600_000 }, token)).toEqual({ status: 409, body: { error: expect.stringContaining('重新看一遍') } });
    expect([workingFiles(root), await rows()]).toEqual([changed, []]);
    const same = await check(AFFLUENT, { gate: 500_000 });
    expect(await writeNow<Refused>(AFFLUENT, { gate: 500_000 }, same.token)).toEqual({ status: 400, body: { error: '和文件里的一样' } });
  });

  test('核对出问题的，文件一个字都不动，存着待写的也还是原来的', async () => {
    const heading = '# ---------- 类：活动和策略 ----------';
    meddle(BANK, heading, `# campaign_docs/platinum_upgrade.md：“升级后送一头牛。”\n${heading}`);
    const changed = workingFiles(root);
    await save(AFFLUENT, { gate: 700_000 });
    const { refused, token } = await check(AFFLUENT, { gate: 600_000 });
    expect(refused).toBeNull();
    expect(await writeNow<Refused>(AFFLUENT, { gate: 600_000 }, token)).toEqual({ status: 409, body: { error: expect.stringContaining('找不到这一句') } });
    expect([workingFiles(root), await rows()]).toEqual([changed, [{ target: AFFLUENT, written: false }]]);
    expect(((await open(AFFLUENT)).definition as { text: string }).text).toContain('value: 700000');
  });

  test('带上的那一句只许变说明，多变一处就报错', async () => {
    const sentence = original[BANK]!.slice(original[BANK]!.indexOf(':AffluentCustomer a owl:Class')).split(' .\n')[0]! + ' .';
    const pieces = (now: string) => JSON.stringify([{ file: AFFLUENT, name: null, was: original[AFFLUENT], now: at60()[AFFLUENT] }, { file: BANK, name: 'AffluentCustomer', was: sentence, now }]);
    const comment = sentence.replace('50 万元', '60 万元');
    for (const [now, problems] of [[comment, []], [comment.replace('"财富客户"', '"富裕客户"'), ['类 财富客户（AffluentCustomer）读不出来', '多出了类 富裕客户（AffluentCustomer）']]] as const) {
      await db.query('DELETE FROM app.change');
      await db.query('INSERT INTO app.change (target, pieces, changed_by) VALUES ($1, $2, $3)', [AFFLUENT, pieces(now), LIN]);
      const found = await plan();
      expect([found.skipped, found.problems]).toEqual([[], problems]);
    }
  });

  test('改原文、填表的也能看过就写', async () => {
    const fields = { ...await fieldsOf('Holding'), label: '持有的产品' };
    const text = original[PAYROLL]!.replace('value: 60', 'value: 90');
    for (const [target, definition, file] of [['Holding', { fields }, BANK], [PAYROLL, { text }, PAYROLL]] as [string, NewDefinition, string][]) {
      expect((await writeNow(target, definition, (await check(target, definition)).token)).body, target).toEqual({ files: [file] });
    }
    expect(workingFiles(root)[BANK]).toMatch(/^:Holding .*"持有的产品"@zh/m);
    expect(workingFiles(root)[PAYROLL]).toBe(text.replace('version: 1', 'version: 2'));
  });

  test('存着和别的一起写也行；和改这个客群说法的是同一句，后存的那一条要重新改', async () => {
    await save(AFFLUENT, { gate: 600_000 });
    await fill('Holding', { label: '持有的产品' });
    await fill('AffluentCustomer', { label: '富裕客户' });
    const { changes, skipped, problems, token } = await plan();
    expect([changes, skipped, problems]).toEqual([[AFFLUENT, 'Holding'], ['财富客户'], []]);
    expect((await write(token)).status).toBe(200);
    expect(workingFiles(root)[AFFLUENT]).toBe(at60()[AFFLUENT]);
    expect(workingFiles(root)[BANK]).toContain('平均不低于 60 万元。');
    expect((await pending()).map((c) => [c.target, c.stale])).toEqual([['AffluentCustomer', true]]);
  });

  test('页头上数没有处置的候选，处置过的、重抽以后没有了的不算', async () => {
    const extraction = async () => (await platform(pool, stack).todo()).extraction;
    const synonym = (label: string): DocumentRecord => ({ source: 'documents', id: `documents:synonym:${label}:holding`, kind: 'synonym', label, name: null, type: null, of: ['holding'], definition: null, places: [] });
    expect(await extraction()).toBe(0);
    await saveCandidates(db, ['持仓', '仓位', '份额'].map((label) => ({ record: synonym(label), isKnown: false })));
    expect(await extraction()).toBe(3);
    await request(`/extraction/candidates/${encodeURIComponent(synonym('持仓').id)}/disposal`, { operator_id: LIN, disposal: { status: 'merged', into: 'Holding' } });
    expect(await extraction()).toBe(2);
    await saveCandidates(db, [{ record: synonym('仓位'), isKnown: false }]);
    expect(await extraction()).toBe((await request<Extracted>('/extraction')).body.candidates.filter((c) => c.ruling.status === 'pending').length);
    expect(await extraction()).toBe(1);
  });
});

describe('存下和写进文件', () => {
  test('存着的可以接着改，可以撤回；写明是谁', async () => {
    expect((await request(at('Holding'), { operator_id: '9999', definition: null })).status).toBe(400);
    await fill('Holding', { label: '持仓记录' });
    await fill('Holding', { label: '持仓', synonyms: ['持有'] });
    expect(await pending()).toEqual([{ target: 'Holding', name: 'Holding', title: expect.any(String), by: '林晓', at: expect.stringMatching(/^20/), stale: false }]);
    expect(await fieldsOf('Holding')).toMatchObject({ label: '持仓', synonyms: ['持有'] });
    expect(workingFiles(root)).toEqual(original);
    expect((await save('Holding', null)).status).toBe(200);
    expect(await pending()).toEqual([]);
    expect((await save('Holding', null)).status).toBe(404);
    expect((await request('/extraction/plan', { operator_id: LIN })).status).toBe(409);
  });

  test('只改说法和限制的，查询除了注释一个字不变，和候选写在同一句里也对得上', async () => {
    const synonym: DocumentRecord = { source: 'documents', id: 'documents:synonym:持仓:holding', kind: 'synonym', label: '持仓', name: null, type: null, of: ['holding'], definition: null, places: [] };
    await saveCandidates(db, [{ record: synonym, isKnown: false }]);
    expect((await request(`/extraction/candidates/${encodeURIComponent(synonym.id)}/disposal`, { operator_id: LIN, disposal: { status: 'merged', into: 'Holding' } })).status).toBe(200);
    await fill('Holding', { label: '持有的产品', comment: '一位客户买的一款产品。' });
    await fill('riskLevel', { label: '风险级别', unit: '档', limits: { required: false, range: { min: 1, max: 6 } } });
    await fill('AffluentCustomer', { label: '财富级客户', synonyms: ['财富客户'] });
    await fill('PhoneChannel', { label: '打电话', synonyms: [] });
    const { ids, changes, skipped, affected, problems, files, after, token } = await plan();
    expect({ ids, changes, skipped, affected, problems }).toEqual({ ids: [synonym.id], changes: ['Holding', 'riskLevel', 'AffluentCustomer', 'PhoneChannel'], skipped: [], affected: [], problems: [] });
    expect(files.map((f) => f.file)).toEqual([BANK, SHAPES]);
    expect(after).toEqual([expect.stringContaining('semantic'), expect.stringContaining('eval:draft')]);
    expect((await write(token)).body.files).toEqual([BANK, SHAPES]);
    expect(workingFiles(root)[BANK]).toMatch(/^:Holding .*"持有的产品"@zh.*"持仓"@zh/m);
    expect(await pending()).toEqual([]);
    expect((await open('riskLevel')).drift.map((d) => d.file)).toEqual([BANK, SHAPES]); // 发布里的还是原来的
  });

  test('改客群、上级和换算，说得出哪几个活动的查询会变，别的活动不变', async () => {
    await fill('Holding', { label: '持有的产品' });
    await save(AFFLUENT, { text: original[AFFLUENT]!.replace('500000', '600000') });
    const first = await plan();
    expect(first.problems).toEqual([]);
    expect(first.affected.length).toBeGreaterThan(0);
    expect(first.affected.length).toBeLessThan(20);
    expect(first.after[0]).toContain('test/oracle.ts');

    const before = (await activeRun(db, stack)).directory;
    const queriesIn = (directory: string) => Object.fromEntries(readdirSync(directory).filter((name) => name.endsWith('.rq')).map((name) => [name, readFileSync(join(directory, name), 'utf8').replace(/^\s*#.*\n/gm, '')]));
    const was = queriesIn(before);
    // 从理财类下面挪出来，就不再继承理财类的策略
    await fill('PensionCampaign', { parent: 'Campaign' });
    await fill('daysSinceAnswer', { derivation: 'monthsSince', unit: '个月' });
    const { problems, affected, token } = await plan();
    expect(problems).toEqual([]);
    expect(affected).toEqual(expect.arrayContaining(first.affected));
    expect((await write(token)).status).toBe(200);

    const release = await createRelease(db, { createdBy: '经办人', reviewedBy: '复核人' }, stack, workingFiles(root));
    await activate(db, release.id, AS_OF, stack);
    const run = await activeRun(db, stack);
    const is = queriesIn(run.directory);
    const changed = new Set(Object.keys(is).filter((name) => is[name] !== was[name]).map((name) => name.split('.')[0]));
    expect(run.campaigns.filter((c) => changed.has(c.campaign)).map((c) => c.label).sort()).toEqual(affected.toSorted());
  });

  test('挪到理财类下面，继承来的策略用不了，写之前就说', async () => {
    await fill('CardCampaign', { parent: 'WealthCampaign' });
    const { problems, token } = await plan();
    expect(problems.join()).toContain('wealth_suitability.yaml');
    expect((await write(token)).status).toBe(409);
  });

  test('原文后来又变过的那一条不写，别的照写；看过计划以后变的，要重新看', async () => {
    await fill('Holding', { label: '持有的产品' });
    await fill('Contact', { label: '联系记录' });
    const { token } = await plan();
    const line = original[BANK]!.split('\n').find((l) => l.startsWith(':Holding '))!;
    meddle(BANK, line, line.replace('rdfs:label "', 'rdfs:label "别人改的'));
    expect((await write(token)).status).toBe(409);
    expect((await pending()).map((c) => [c.target, c.stale])).toEqual([['Holding', true], ['Contact', false]]);
    const now = await plan();
    expect([now.changes, now.skipped, now.problems]).toEqual([['Contact'], [expect.stringContaining('别人改的')], []]);
    expect((await write(now.token)).status).toBe(200);
    expect(workingFiles(root)[BANK]).toContain('"别人改的');
    expect((await pending()).map((c) => c.target)).toEqual(['Holding']);
    // 只剩写不进去的
    const left = await plan();
    expect([left.files, left.changes]).toEqual([[], []]);
    expect((await write(left.token)).status).toBe(409);
    // 重新改，照的是现在的原文
    expect((await fieldsOf('Holding')).label).toContain('别人改的');
    expect((await fill('Holding', { label: '持有的产品' })).body.change?.stale).toBe(false);
  });

  test('别处还写着同一条的，读出来和要写的不一样，不写', async () => {
    writeFileSync(join(root, 'ontology/campaigns.ttl'), `${original['ontology/campaigns.ttl']} :Contact rdfs:comment "藏着的"@zh .\n`);
    await fill('Contact', { label: '联系记录' });
    const { problems, token } = await plan();
    expect(problems).toEqual(['类 联系记录（Contact）读出来的和要写的不一样']);
    expect((await write(token)).status).toBe(409);
    expect(workingFiles(root)[BANK]).toBe(original[BANK]);
  });
});

test('在容器里看得到，存不了', async () => {
  const inside = appOn(stackOn('-changes-test', PORTS, stack.releases, { fuseki: 'http://127.0.0.1:1', ontop: undefined }));
  expect((await request<Editable>(at('Holding'), undefined, inside)).body.read_only).toContain('容器');
  expect((await request(at('Holding'), { operator_id: LIN, definition: null }, inside)).status).toBe(409);
  const { token } = await check(AFFLUENT, { gate: 600_000 });
  expect(await request(`${at(AFFLUENT)}/write`, { operator_id: LIN, definition: { gate: 600_000 }, token }, inside)).toEqual({ status: 409, body: { error: expect.stringContaining('容器') } });
});
