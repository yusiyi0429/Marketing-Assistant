// 抽取页走一遍：入库、处置、看计划、写进文件、存成发布，活动的查询一个字不变。用自己的一套进程、临时库和临时的工作目录。
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Hono } from 'hono';
import type { Client, Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { AdoptionPreview, Disposal, Extracted, ReviewedCandidate, WritePlan, WrittenFiles } from '../../src/api.ts';
import { BUILD_DIR, ROOT } from '../../src/config.ts';
import { openPool } from '../../src/db/client.ts';
import { stackOn, stopJava } from '../../src/engine/processes.ts';
import { activate, activeRun, createRelease, workingDocs, workingFiles } from '../../src/engine/release.ts';
import { fromDocuments } from '../../src/extract/records.ts';
import { saveCandidates } from '../../src/extract/store.ts';
import { Rejected } from '../../src/rejected.ts';
import { loadSemantics } from '../../src/semantic/semantics.ts';
import { extractionRoutes } from '../../src/server/extraction.ts';
import { ORACLE } from '../oracle.ts';
import { temporaryDatabase } from './helpers.ts';

const AS_OF = '2026-12-28';
const LIN = '1001'; // 名单里编的一位，林晓
const PORTS = { fuseki: 33081, ontop: 38121, checker: 33082, trial: 38119 };
const stack = stackOn('-adopt-test', PORTS, join(BUILD_DIR, 'adopt-test-releases'));
/** 临时的工作目录，照仓库里的抄一份。 */
const root = join(BUILD_DIR, 'adopt-test-root');
const outputs = join(BUILD_DIR, 'adopt-test-outputs');
const [BANK, INVERSE, DERIVED, RECORDED] = ['ontology/bank.ttl', 'tables:inverse:feedback.customer_id', 'tables:derived:feedback.feedback_date', 'tables:property:feedback.created_at'];
const [PLATINUM, HOLDING, FEE] = ['documents:class:白金卡', 'documents:synonym:持仓:holding', 'documents:property:年费'];
let db: Client;
let drop: () => Promise<void>;
let pool: Pool;
let app: Hono;

/** 模型两遍的输出，照 pnpm eval:extract 存的样子编一份小的。 */
function writeOutputs(): void {
  const docs = ['platinum_upgrade', 'fund_top_up', 'first_card_offer'].map((name) => ({ path: `campaign_docs/${name}.md`, text: '' }));
  const both = [
    { kind: 'class', label: '白金卡', name: 'PlatinumCard', parent: '信用卡', definition: '信用卡里的一种。', quotes: [{ doc: 1, quote: '已经持有白金卡的客户，改为介绍现有权益' }] },
    { kind: 'synonym', phrase: '持仓', of: 'holding', quotes: [{ doc: 2, quote: '通话中先做持仓回顾' }] },
    { kind: 'property', label: '年费', name: 'annualFee', of: 'product', type: 'number', definition: '一年收多少。', quotes: [{ doc: 1, quote: '首年免年费' }, { doc: 3, quote: '首次申办信用卡' }] },
    { kind: 'class', label: '定存', name: 'FixedDeposit', parent: 'product', definition: '本体里已经有的说法。', quotes: [{ doc: 1, quote: '白金卡' }] },
    { kind: 'class', label: '钻石卡', name: 'DiamondCard', parent: '信用卡', definition: '文档里没有的原句。', quotes: [{ doc: 1, quote: '钻石卡客户' }] },
  ];
  const once = { kind: 'class', label: '普卡', name: 'BasicCard', parent: '信用卡', definition: '只有一遍抽到。', quotes: [{ doc: 3, quote: '普卡' }] };
  const attempt = (candidates: object[]) => [{ content: JSON.stringify({ candidates }), complete: true, usage: {}, ms: 1 }];
  mkdirSync(outputs, { recursive: true });
  writeFileSync(join(outputs, 'outputs.json'), JSON.stringify({ model: '编的', names: null, docs, runs: [attempt([...both, once]), attempt(both)], failures: [], calls: [] }));
}
const importDocuments = async () => saveCandidates(db, fromDocuments(outputs, workingDocs(root), (await loadSemantics(stack.fuseki.endpoint)).vocabulary));

beforeAll(async () => {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  for (const directory of ['ontology', 'rules', 'functions', 'actions', 'campaign_docs']) cpSync(join(ROOT, directory), join(root, directory), { recursive: true });
  writeOutputs();
  ({ db, drop } = await temporaryDatabase('adopt_test', { customers: 2_000, seed: 7, asOf: AS_OF }));
  await activate(db, (await createRelease(db, { createdBy: '经办人', reviewedBy: '复核人' }, stack)).id, AS_OF, stack);
  pool = openPool('adopt_test');
  app = new Hono().onError((e, c) => (e instanceof Rejected ? c.json({ error: e.message }, e.status) : c.json({ error: String(e) }, 500))).route('/api/extraction', extractionRoutes(pool, stack, root));
});
afterAll(async () => {
  await Promise.all([stack.fuseki, stack.ontop, stack.checker, stack.trial].map(stopJava));
  await pool.end();
  await drop();
  for (const directory of [root, outputs, stack.releases]) rmSync(directory, { recursive: true, force: true });
});

type Refused = { error: string };
async function request<T>(path: string, body?: object, to = app): Promise<{ status: number; body: T }> {
  const res = await to.request(`/api/extraction${path}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify({ operator_id: LIN, ...body }), headers: { 'Content-Type': 'application/json' } });
  return { status: res.status, body: await res.json() as T };
}
const dispose = <T = Extracted>(id: string, disposal: Disposal | null, body = {}) => request<T>(`/candidates/${encodeURIComponent(id)}/disposal`, { disposal, ...body });
/** 照默认的采纳，改几样。 */
async function adopt<T = Extracted>(id: string, change: object = {}) {
  return dispose<T>(id, { status: 'adopted', adoption: { ...(await one(id)).proposed, ...change } });
}
const all = async () => (await request<Extracted>('')).body.candidates;
async function one(id: string): Promise<ReviewedCandidate> {
  const found = (await all()).find((c) => c.id === id);
  if (!found) throw new Error(`没有 ${id}`);
  return found;
}
const plan = async () => (await request<WritePlan>('/plan', {})).body;
const write = <T = Refused>(token: string) => request<T>('/write', { token });
const onDisk = () => ({ ...workingFiles(root), ...workingDocs(root) });
/** 临时文件以点开头，workingFiles 不读，另外看有没有剩下的。 */
const leftovers = () => readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.writing'));
const segment = async () => (await all()).find((c) => c.kind === 'segment' && c.proposed.name === 'NoHoldsTimeDeposit')!.id;

describe('入库', () => {
  test('表结构和口径重跑一遍，本体里已经有的不列', async () => {
    const { status, body } = await request<Extracted>('/refresh', {});
    expect(status).toBe(200);
    expect(body.candidates.map((c) => c.id)).toEqual(expect.arrayContaining([INVERSE, DERIVED, RECORDED]));
    expect(body.candidates.filter((c) => c.proposed.name === 'birthDate' || c.ruling.status !== 'pending')).toEqual([]);
    expect(body.extracted_at).toMatchObject({ tables: expect.any(String), rules: expect.any(String), documents: null });
    expect(body.read_only).toBeNull();
    expect(await one(INVERSE)).toMatchObject({ kind: 'inverse', proposed: { name: expect.any(String), label: '有活动反馈', parent: null }, blocked: null });
    expect((await one(DERIVED)).proposed.label).toBe('距反馈天数');
    expect((await one(RECORDED)).rules).toBe('写不了：口径里没有带时刻的类型');
  });

  test('文档的只留至少两遍都抽到、原句对得上、本体里没有的', async () => {
    await importDocuments();
    const documents = (await all()).filter((c) => c.source === 'documents');
    expect(documents.map((c) => c.id).sort()).toEqual([FEE, HOLDING, PLATINUM].sort());
    const line = readFileSync(join(root, 'campaign_docs/platinum_upgrade.md'), 'utf8').split('\n').findIndex((l) => l.includes('已经持有白金卡的客户')) + 1;
    expect(documents.find((c) => c.id === PLATINUM)).toMatchObject({
      kind: 'subclass', proposed: { name: 'PlatinumCard', label: '白金卡', parent: 'CreditCard' }, warnings: ['数据里没有这个取值，条件会永远成立或者永远不成立'],
      places: [{ file: 'campaign_docs/platinum_upgrade.md', line, quote: '已经持有白金卡的客户，改为介绍现有权益' }],
    });
    expect(documents.find((c) => c.id === FEE)).toMatchObject({ kind: 'property', proposed: { parent: 'Product' }, warnings: ['没有绑定到哪张表，没有数据'] });
    expect(documents.find((c) => c.id === HOLDING)).toMatchObject({ kind: 'synonym', proposed: { parent: 'Holding' } });
  });
});

describe('处置', () => {
  test('名单里没有的人、对不上的名字、没有的候选，都不收', async () => {
    const rejected: Disposal = { status: 'rejected', reason: 'not_concept' };
    expect(await dispose<Refused>(RECORDED, rejected, { operator_id: '9999' })).toEqual({ status: 400, body: { error: '没有这个工号，请重新签入' } });
    expect((await dispose('tables:property:none.none', rejected)).status).toBe(404);
    expect((await dispose(RECORDED, { status: 'rejected', reason: '别的' } as unknown as Disposal)).status).toBe(400);
    for (const [id, change, why] of [
      [PLATINUM, { name: 'platinum' }, '大驼峰'], [PLATINUM, { name: 'CreditCard' }, '已经有了'], [PLATINUM, { parent: 'Nothing' }, '没有 Nothing 这个类'],
      [PLATINUM, { label: ' \n ' }, '没有写中文名'], [FEE, { parent: null }, '没有选它属于哪个类'], [HOLDING, { name: 'X', label: 'x' }, '只能合并或者驳回'],
    ] as const) {
      const { status, body } = await adopt<Refused>(id, change);
      expect([status, body.error]).toEqual([400, expect.stringContaining(why)]);
    }
    expect((await dispose<Refused>(INVERSE, { status: 'merged', into: 'Holding' })).status).toBe(400);
    expect((await all()).every((c) => c.ruling.status === 'pending')).toBe(true);
  });

  test('采纳之前就看得到要写哪几行，不能这样采纳的说得出为什么，都不存处置', async () => {
    const preview = async (id: string, change = {}) => {
      const res = await app.request(`/api/extraction/candidates/${encodeURIComponent(id)}/preview`, {
        method: 'POST', body: JSON.stringify({ adoption: { ...(await one(id)).proposed, ...change } }), headers: { 'Content-Type': 'application/json' },
      });
      return await res.json() as AdoptionPreview;
    };
    const { refused, files } = await preview(PLATINUM, { label: '信用卡白金卡' });
    expect([refused, files.map((f) => [f.file, f.hunks.length])]).toEqual([null, [[BANK, 1]]]);
    expect(files[0]!.hunks[0]).toMatchObject({ removed: [], added: expect.arrayContaining([expect.stringMatching(/^:PlatinumCard .*:CreditCard/)]) });
    expect(files[0]!.hunks[0]!.added.join('\n')).toContain('"信用卡白金卡"@zh');
    expect(await preview(PLATINUM, { name: 'CreditCard' })).toEqual({ refused: expect.stringContaining('已经有了'), files: [] });
    expect((await preview(await segment())).files.map((f) => f.file)).toEqual(expect.arrayContaining(['rules/segments/no_holds_time_deposit.yaml']));
    expect((await all()).every((c) => c.ruling.status === 'pending')).toBe(true);
    expect((await request<Record<string, string>>('/documents')).body['campaign_docs/platinum_upgrade.md']).toContain('已经持有白金卡的客户');
  });

  test('采纳记下谁和什么时候，可以反悔；别的已经采纳的名字不能再用', async () => {
    await adopt(PLATINUM);
    expect((await one(PLATINUM)).ruling).toMatchObject({ status: 'adopted', by: '林晓', at: expect.stringMatching(/^20\d\d-/), written: false });
    expect((await request<Extracted>('')).body.terms).toContainEqual({ name: 'PlatinumCard', label: '白金卡', kind: 'class' });
    expect((await adopt<Refused>(await segment(), { name: 'PlatinumCard' })).body.error).toContain('已经有了');
    await dispose(PLATINUM, null);
    expect((await one(PLATINUM)).ruling).toEqual({ status: 'pending' });
  });

  test('整批采纳只收表结构来的，有一条不行就都不采纳', async () => {
    for (const other of [await segment(), PLATINUM, RECORDED]) expect((await request('/adopt', { ids: [INVERSE, other] })).status).toBe(400);
    expect((await one(INVERSE)).ruling.status).toBe('pending');
    expect((await request('/adopt', { ids: [INVERSE, DERIVED] })).status).toBe(200);
    expect([(await one(INVERSE)).ruling.status, (await one(DERIVED)).ruling.status]).toEqual(['adopted', 'adopted']);
  });

  test('再抽一遍处置还在；数据的条数变了不算，定义变了才重新问', async () => {
    await dispose(RECORDED, { status: 'rejected', reason: 'not_concept' });
    await adopt(PLATINUM);
    const again = async () => { await request('/refresh', {}); await importDocuments(); return Promise.all([RECORDED, INVERSE, PLATINUM].map(async (id) => (await one(id)).ruling.status)); };
    const before = (await one(RECORDED)).data;
    await db.query("DELETE FROM feedback WHERE feedback_id = (SELECT min(feedback_id) FROM feedback)");
    expect(await again()).toEqual(['rejected', 'adopted', 'adopted']);
    expect((await one(RECORDED)).data).not.toBe(before);
    await db.query('ALTER TABLE feedback ALTER created_at DROP NOT NULL');
    expect(await again()).toEqual(['pending', 'adopted', 'adopted']);
    await db.query('ALTER TABLE feedback ALTER created_at SET NOT NULL');
    await request('/refresh', {});
    await dispose(RECORDED, { status: 'rejected', reason: 'not_concept' });
  });
});

describe('写进文件', () => {
  let original: ReturnType<typeof onDisk>;

  test('核对不过的写不了，一个文件都没有动', async () => {
    original = onDisk();
    // 年费挂在白金卡上，白金卡又反悔了
    await adopt(FEE, { parent: 'PlatinumCard' });
    await dispose(PLATINUM, null);
    const { problems, token } = await plan();
    expect(problems).toEqual([expect.stringContaining('本体里没有 PlatinumCard 这个类')]);
    const { status, body } = await write(token);
    expect([status, body.error]).toEqual([409, expect.stringContaining('没有写')]);
    expect(onDisk()).toEqual(original);
    await dispose(FEE, null);
    expect((await one(FEE)).ruling.status).toBe('pending');
  });

  test.each([
    ['口径编译不过', 'rules/campaigns/pension_week.yaml', (text: string) => text.replace('path: age', 'path: nothing'), /^rules\/campaigns\/pension_week\.yaml:\d+ .*nothing/],
    ['函数写错了', 'functions/phone_contacts.yaml', (text: string) => text.replace('on: Customer', 'on: Nobody'), /^functions\/phone_contacts\.yaml:\d+ /],
    ['Turtle 写错了', 'ontology/campaigns.ttl', (text: string) => `${text}:PensionWeek nothing:here "x" .\n`, /^ontology\/campaigns\.ttl:\d+ .*nothing/],
    // 别处已经给这个名字写过一句，照行首认声明看不见它
    ['读出来的比要加的多', 'ontology/campaigns.ttl', (text: string) => `${text} :PlatinumCard :unit "张"@zh .\n`, /^类 白金卡（PlatinumCard）读出来的和要写的不一样$/],
  ])('%s，说清哪里不对，写不了', async (_what, file, spoil, why) => {
    await adopt(PLATINUM);
    await adopt(await segment());
    const spoiled = spoil(original[file]!);
    writeFileSync(join(root, file), spoiled);
    const { problems, token } = await plan();
    expect(problems).toEqual([expect.stringMatching(why)]);
    expect((await write(token)).status).toBe(409);
    expect(onDisk()).toEqual({ ...original, [file]: spoiled });
    writeFileSync(join(root, file), original[file]!);
    await dispose(await segment(), null);
  });

  test('看过计划以后文件或者处置变过，写不进去', async () => {
    await dispose(HOLDING, { status: 'merged', into: 'Holding' });
    const { token } = await plan();
    const path = join(root, BANK);
    writeFileSync(path, `${original[BANK]}# 别人加的一行\n`);
    expect((await write(token)).status).toBe(409);
    expect(onDisk()).toEqual({ ...original, [BANK]: `${original[BANK]}# 别人加的一行\n` });
    writeFileSync(path, original[BANK]!);

    await adopt(await segment(), { name: 'NoDepositCustomer', label: '未持有定期存款的客户' });
    expect((await write(token)).status).toBe(409);
    expect(onDisk()).toEqual(original);
  });

  test('写到一半出错，改过的换回原样，处置还算没有写', async () => {
    // 客群那个文件的位置上有一个目录，改名改不过去
    const blocked = join(root, 'rules/segments/no_deposit_customer.yaml');
    mkdirSync(blocked);
    expect((await write((await plan()).token)).status).toBe(500);
    rmSync(blocked, { recursive: true });
    expect(onDisk()).toEqual(original);
    expect(leftovers()).toEqual([]);
    expect((await one(PLATINUM)).ruling).toMatchObject({ status: 'adopted', written: false });
  });

  test('写完存得成发布，20 个活动的查询逐字相同，没有采纳的一行都没有动', async () => {
    const { ids, files, problems, after, token } = await plan();
    expect(problems).toEqual([]);
    expect(ids.toSorted()).toEqual([INVERSE, DERIVED, PLATINUM, HOLDING, await segment()].sort());
    expect(files.map((f) => f.file).sort()).toEqual([BANK, 'rules/segments/no_deposit_customer.yaml']);
    expect(after).toEqual([expect.stringContaining('pnpm exec vitest run -u --project integration semantic'), expect.stringContaining('pnpm eval:draft')]);
    expect(onDisk()).toEqual(original);

    // 同时点两次，只写一次
    const [first, second] = await Promise.all([write<WrittenFiles>(token), write<WrittenFiles>(token)]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    expect([first, second].find((r) => r.status === 200)!.body.files.toSorted()).toEqual([BANK, 'rules/segments/no_deposit_customer.yaml']);
    expect(leftovers()).toEqual([]);

    // 写下的就是计划里看到的：去掉加的几行，换回同义词那一行，和原来一样
    const written = onDisk();
    const lines = written[BANK]!.split('\n');
    for (const { line, removed, added } of files.find((f) => f.file === BANK)!.hunks.toReversed()) {
      expect(lines.splice(line - 1, added.length, ...removed)).toEqual(added);
      if (removed.length > 0) expect([removed, added]).toEqual([[expect.stringMatching(/^:Holding /)], [expect.stringContaining('skos:altLabel "持仓"@zh')]]);
    }
    expect(lines.join('\n')).toBe(original[BANK]);
    const { [BANK]: _, 'rules/segments/no_deposit_customer.yaml': added, ...rest } = written;
    const { [BANK]: __, ...untouched } = original;
    expect(rest).toEqual(untouched);
    expect(added).toContain('segment: NoDepositCustomer');
    expect(written[BANK]).toContain('# campaign_docs/platinum_upgrade.md：“已经持有白金卡的客户，改为介绍现有权益”\n:PlatinumCard ');

    const queriesIn = async () => {
      const { directory } = await activeRun(db, stack);
      return Object.fromEntries(readdirSync(directory).filter((name) => name.endsWith('.rq')).map((name) => [name, readFileSync(join(directory, name), 'utf8')]));
    };
    const before = await queriesIn();
    const release = await createRelease(db, { createdBy: '经办人', reviewedBy: '复核人' }, stack, workingFiles(root));
    expect(release.isNew).toBe(true);
    await activate(db, release.id, AS_OF, stack);
    expect(Object.keys(before).filter((name) => name.endsWith('.suitable.rq'))).toHaveLength(Object.keys(ORACLE).length);
    expect(await queriesIn()).toEqual(before);
  });

  test('写过的不能再改，也不会再问；没有别的要写', async () => {
    await request('/refresh', {});
    await importDocuments();
    for (const id of [INVERSE, DERIVED, PLATINUM, HOLDING]) expect((await one(id)).ruling).toMatchObject({ by: '林晓', written: true });
    expect((await one(RECORDED)).ruling).toMatchObject({ status: 'rejected', reason: 'not_concept' });
    expect(await dispose<Refused>(PLATINUM, null)).toEqual({ status: 409, body: { error: '已经写进文件了，要改就改文件' } });
    expect((await request('/plan', {})).status).toBe(409);
  });
});

test('在容器里只能看，不能处置，也不能写', async () => {
  const contained = stackOn('-adopt-test', PORTS, stack.releases, { fuseki: 'http://127.0.0.1:1', ontop: undefined });
  const inside = new Hono().onError((e, c) => c.json({ error: (e as Error).message }, (e as Rejected).status)).route('/api/extraction', extractionRoutes(pool, contained, root));
  const { status, body } = await request<Extracted>('', undefined, inside);
  expect([status, body.read_only]).toEqual([200, expect.stringContaining('容器')]);
  expect(body.candidates.length).toBeGreaterThan(0);
  for (const [path, own] of [[`/candidates/${encodeURIComponent(FEE)}/disposal`, { disposal: null }], ['/adopt', { ids: [INVERSE] }], ['/plan', {}], ['/write', { token: 'x' }]] as const) {
    expect((await request<Refused>(path, own, inside)).status, path).toBe(409);
  }
});
