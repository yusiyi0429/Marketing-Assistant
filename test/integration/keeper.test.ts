// 引擎在别的容器里时怎么切换：应用把文件发给看护，由看护起停。这里看护和应用在同一个进程里，走的是同样的 HTTP。
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { join } from 'node:path';
import type { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { BUILD_DIR, KEEPER_DIR, ROOT, RUN_DIR } from '../../src/config.ts';
import { campaignsFor } from '../../src/engine/evaluate.ts';
import { startKeeper } from '../../src/engine/keeper.ts';
import { isUp, stackOn, stopJava } from '../../src/engine/processes.ts';
import { activate, createRelease, currentRun, temporaryRun } from '../../src/engine/release.ts';
import { recommend } from '../../src/outreach/standing.ts';
import { loadSemantics } from '../../src/semantic/semantics.ts';
import { temporaryDatabase } from './helpers.ts';

const AS_OF = '2026-12-28';
const LATER = '2027-02-15'; // 养老理财体验周 2027-01-31 结束
const CALLER = '900000111'; // 60 周岁，有一笔 10 天后到期的定期

const KEEPERS = { fuseki: 'http://127.0.0.1:33044', ontop: 'http://127.0.0.1:33045' };
const releases = join(BUILD_DIR, 'keeper-test-releases');
const STACK = ['-keeper-test', { fuseki: 33042, ontop: 38091, checker: 33043, trial: 38114 }, releases, KEEPERS] as const;
const stack = stackOn(...STACK);
const spare = stackOn('-keeper-spare', { fuseki: 0, ontop: 38092, checker: 33046, trial: 0 }, releases, KEEPERS);

let db: Client;
let drop: () => Promise<void>;
let releaseId: number;
let keepers: { fuseki: Server; ontop: Server };
const keep = (kind: 'fuseki' | 'ontop') => startKeeper(kind, stack[kind].name, Number(new URL(KEEPERS[kind]).port));
const record = (kind: 'fuseki' | 'ontop') => join(KEEPER_DIR, `${stack[kind].name}.json`);
const kill = (kind: 'fuseki' | 'ontop') => process.kill(Number(readFileSync(join(RUN_DIR, `${stack[kind].name}.pid`), 'utf8')), 'SIGKILL');
const healthy = (kind: 'fuseki' | 'ontop') => fetch(`${KEEPERS[kind]}/healthz`).then((res) => res.status, () => 0); // 刚换过看护，旧连接会断

/** 能联系的都算，推荐了的在前。 */
const campaigns = async () => { const { items, suppressed } = await recommend(db, CALLER, 3, stack); return [...items, ...suppressed].map((i) => i.campaign); };

beforeAll(async () => {
  ({ db, drop } = await temporaryDatabase('keeper_test', { customers: 2_000, seed: 5, asOf: AS_OF }));
  for (const kind of ['fuseki', 'ontop'] as const) rmSync(record(kind), { force: true });
  keepers = { fuseki: await keep('fuseki'), ontop: await keep('ontop') };
  releaseId = (await createRelease(db, { createdBy: '经办人', reviewedBy: '复核人' }, stack)).id;
  await activate(db, releaseId, AS_OF, stack);
});
afterAll(async () => {
  await Promise.all([stack.fuseki, stack.ontop, stack.checker, stack.trial, spare.ontop, spare.checker].map(stopJava));
  for (const server of Object.values(keepers)) server.close();
  await drop();
  for (const path of [releases, record('fuseki'), record('ontop')]) rmSync(path, { recursive: true, force: true });
});

// 看护会说自己在做什么
beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

test('发布的文件发过去，两个引擎都换上；检查用的那个用完就停', async () => {
  expect(await campaigns()).toEqual(['PensionWeek', 'TimeDepositRenewal', 'SeniorDepositCare']);
  await activate(db, releaseId, LATER, stack);
  expect(await campaigns()).not.toContain('PensionWeek');
  await activate(db, releaseId, AS_OF, stack);
  expect(await campaigns()).toEqual(['PensionWeek', 'TimeDepositRenewal', 'SeniorDepositCare']);
  expect(await isUp(stack.checker)).toBe(false);
});

test('看护起的 Ontop 也知道视图 last_answer 的哪一列唯一', () => {
  const pid = readFileSync(join(RUN_DIR, `${stack.ontop.name}.pid`), 'utf8');
  const command = execFileSync('ps', ['-ww', '-o', 'command=', '-p', pid], { encoding: 'utf8' });
  expect(readFileSync(/--constraint (\S+)/.exec(command)![1]!, 'utf8')).toBe('last_answer:feedback_id\n');
});

test('重放别的基准日：临时另起一个，用完就停，正在运行的不受影响', async () => {
  const then = await temporaryRun(db, releaseId, LATER, spare, (run) => campaignsFor(run, CALLER, 'contactableFor'));
  expect(then).not.toContain('PensionWeek');
  expect(await isUp(spare.ontop)).toBe(false);
  expect(await campaigns()).toContain('PensionWeek');
});

test('新的起不来：说得出原因，两个引擎都换回原来的', async () => {
  const { rows } = await db.query<{ release_id: number }>(
    `INSERT INTO app.rule_release (content_hash, files)
     SELECT 'unstartable', jsonb_set(jsonb_set(files, '{ontology/mapping.ttl}', to_jsonb(replace(files->>'ontology/mapping.ttl', '"birth_date"', '"no_such_column"'))),
       '{ontology/campaigns.ttl}', to_jsonb(replace(files->>'ontology/campaigns.ttl', '"养老理财体验周"@zh', '"养老理财体验月"@zh')))
     FROM app.rule_release WHERE release_id = $1 RETURNING release_id`, [releaseId],
  );
  await expect(activate(db, rows[0]!.release_id, AS_OF, stack)).rejects.toThrow(/ontop-keeper-test 没有启动成功[\s\S]*no_such_column/);
  expect(await currentRun(db)).toEqual({ releaseId, asOf: AS_OF });
  expect(await campaigns()).toEqual(['PensionWeek', 'TimeDepositRenewal', 'SeniorDepositCare']);
  expect((await loadSemantics(stack.fuseki.endpoint)).campaigns.find((c) => c.name === 'PensionWeek')!.label).toBe('养老理财体验周');
});

test('切到一半按 Ctrl+C：做完才停，引擎和记的发布对得上', async () => {
  const script = `
    import { connect } from '${ROOT}/src/db/client.ts';
    import { stackOn } from '${ROOT}/src/engine/processes.ts';
    import { activate } from '${ROOT}/src/engine/release.ts';
    const client = await connect('keeper_test');
    console.log('开始切换');
    await activate(client, ${releaseId}, '${LATER}', stackOn(...${JSON.stringify(STACK)}));
    await client.end();`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '';
  child.stderr.on('data', (text: Buffer) => { said += text.toString(); });
  await once(child.stdout, 'data');
  setTimeout(() => child.kill('SIGINT'), 1_500); // 这时本体已经查过，正在换引擎
  expect(await once(child, 'exit')).toEqual([0, null]);
  expect(said).toContain('正在切换发布，做完才能停');
  expect(await currentRun(db)).toEqual({ releaseId, asOf: LATER });
  expect(await campaigns()).not.toContain('PensionWeek');
  await activate(db, releaseId, AS_OF, stack);
});

test.for(['fuseki', 'ontop'] as const)('%s 自己退出，看护把它起回来；容器重启也一样，都不用应用再发文件', async (kind) => {
  kill(kind);
  await expect.poll(() => vi.mocked(console.error).mock.calls.flat().join(), { timeout: 5_000 }).toContain(`${stack[kind].name} 自己退出了`);
  expect(await campaigns()).toEqual(['PensionWeek', 'TimeDepositRenewal', 'SeniorDepositCare']); // 没起回来的那几秒，评估会等
  await expect.poll(() => healthy(kind), { timeout: 15_000 }).toBe(200);

  keepers[kind].close();
  keepers[kind].closeAllConnections();
  kill(kind);
  keepers[kind] = await keep(kind);
  await expect.poll(() => healthy(kind)).toBe(503);
  await expect.poll(() => healthy(kind), { timeout: 15_000 }).toBe(200);
  expect(await campaigns()).toEqual(['PensionWeek', 'TimeDepositRenewal', 'SeniorDepositCare']);
  expect((await loadSemantics(stack.fuseki.endpoint)).campaigns).toHaveLength(20);
});

test('记着的文件起不来：看护照样听着，应用发来能用的就换上', async () => {
  keepers.ontop.close();
  keepers.ontop.closeAllConnections();
  await stopJava({ ...stack.ontop, keeper: undefined });
  const good = JSON.parse(readFileSync(record('ontop'), 'utf8')) as { files: Record<string, string> };
  writeFileSync(record('ontop'), JSON.stringify({ ...good, files: { ...good.files, 'mapping.ttl': '写坏了' } }));
  keepers.ontop = await keep('ontop');
  await activate(db, releaseId, AS_OF, stack);
  expect(await healthy('ontop')).toBe(200);
  expect(await campaigns()).toEqual(['PensionWeek', 'TimeDepositRenewal', 'SeniorDepositCare']);
});
