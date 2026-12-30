// 发布和运行。发布是本体、口径、函数、动作四样文件的一份快照，一个发布加一个基准日就是一次运行。
// 引擎只从发布运行，切换发布或基准日都要重新生成、重启 Fuseki 和 Ontop。约定见实施计划第 9.1 节。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { Client } from 'pg';
import { compileActions, type Action } from '../actions/compile.ts';
import { rehearse } from '../actions/submit.ts';
import { ONTOLOGY_DIR, ROOT } from '../config.ts';
import { assertDate } from '../dates.ts';
import { compileRules } from '../rules/compile.ts';
import { generate, type ManifestCampaign } from '../rules/generate.ts';
import { parseRules, RuleProblems, type RuleSet } from '../rules/load.ts';
import { loadSemantics, type Semantics } from '../semantic/semantics.ts';
import { datasetAsOf } from '../synth/generate.ts';
import { devStack, startFuseki, startOntop, stopJava, type Stack } from './processes.ts';

/** 路径（相对仓库根目录）到全文。 */
type Files = Record<string, string>;

function readFiles(directory: string): Files {
  const paths = readdirSync(join(ROOT, directory), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && !e.name.startsWith('.'))
    .map((e) => relative(ROOT, join(e.parentPath, e.name)));
  return Object.fromEntries(paths.sort().map((path) => [path, readFileSync(join(ROOT, path), 'utf8')]));
}

function writeFiles(directory: string, files: Files): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(directory, path)), { recursive: true });
    writeFileSync(join(directory, path), content);
  }
}

/** 工作目录里要存进发布的全部文件。 */
const workingFiles = (): Files => ({ ...readFiles('ontology'), ...readFiles('rules'), ...readFiles('functions'), ...readFiles('actions') });

/** 工作目录里的函数。起草出来的口径要放进工作目录，引用对着这里的写。 */
export const workingFunctions = (): RuleSet['functions'] => parseRules(readFiles('functions')).functions;

/** 临时起一个 Fuseki 把本体读出来，读完就停。正在运行的那个装的是已经生效的发布。 */
async function readSemantics(stack: Stack, ontologyDir: string): Promise<Semantics> {
  await startFuseki(stack.checker, ontologyDir);
  try {
    return await loadSemantics(stack.checker.endpoint);
  } finally {
    await stopJava(stack.checker);
  }
}

export type Signatures = { createdBy: string; reviewedBy: string };

/** 把工作目录存成一个发布，要有经办和复核两个人。检查全部通过才存；内容和已有的发布相同，就用已有的。 */
export async function createRelease(client: Client, names: Signatures, stack = devStack, files = workingFiles()): Promise<{ id: number; isNew: boolean }> {
  const signed = { createdBy: names.createdBy.trim(), reviewedBy: names.reviewedBy.trim() };
  if (signed.createdBy === '' || signed.reviewedBy === '') throw new Error('发布要写明经办和复核');
  if (signed.createdBy === signed.reviewedBy) throw new Error('经办和复核不能是同一个人');
  return saveFiles(client, signed, stack, files);
}

async function saveFiles(client: Client, names: Signatures | null, stack: Stack, files: Files): Promise<{ id: number; isNew: boolean }> {
  const semantics = await readSemantics(stack, ONTOLOGY_DIR);
  const rules = compileRules(parseRules(files, { forRelease: true }), semantics, readFiles('campaign_docs'));
  const asOf = await datasetAsOf(client);
  const { campaigns } = generate(rules, semantics.vocabulary.enumValues, asOf);
  const refused = await rehearse(client, compileActions(files, semantics), { campaigns, asOf });
  if (refused.length > 0) {
    throw new RuleProblems(refused.map(({ action, message }) => ({ file: `actions/${action}.yaml`, line: null, at: 'effects', message: `照着写了一遍，数据库不接受：${message}` })));
  }
  const hash = createHash('sha256').update(JSON.stringify(Object.entries(files).sort())).digest('hex');
  const inserted = await client.query<{ release_id: number }>(
    `INSERT INTO app.rule_release (content_hash, files, created_by, reviewed_by) VALUES ($1, $2, $3, $4)
     ON CONFLICT (content_hash) DO NOTHING RETURNING release_id`,
    [hash, files, names?.createdBy ?? null, names?.reviewedBy ?? null],
  );
  if (inserted.rows[0]) return { id: inserted.rows[0].release_id, isNew: true };
  const existing = await client.query<{ release_id: number }>('SELECT release_id FROM app.rule_release WHERE content_hash = $1', [hash]);
  return { id: existing.rows[0]!.release_id, isNew: false };
}

const ACTIONS = 'actions.json';
const ontologyDirectory = (stack: Stack, releaseId: number) => join(stack.releases, String(releaseId), 'ontology');
const runDirectory = (stack: Stack, releaseId: number, asOf: string) => join(stack.releases, String(releaseId), asOf);

/** 把一个发布展开成文件，按基准日生成规则、查询和清单。 */
async function prepare(client: Client, releaseId: number, asOf: string, stack: Stack) {
  assertDate(asOf);
  const release = (await client.query<{ files: Files }>('SELECT files FROM app.rule_release WHERE release_id = $1', [releaseId])).rows[0];
  if (!release) throw new Error(`没有发布 ${releaseId}，用 pnpm release:list 看有哪些`);
  const ontology = ontologyDirectory(stack, releaseId);
  writeFiles(dirname(ontology), release.files);
  const semantics = await readSemantics(stack, ontology);
  const { campaigns, files } = generate(compileRules(parseRules(release.files), semantics), semantics.vocabulary.enumValues, asOf);
  const actions = compileActions(release.files, semantics);
  const generated = runDirectory(stack, releaseId, asOf);
  rmSync(generated, { recursive: true, force: true });
  writeFiles(generated, { ...files, 'manifest.json': JSON.stringify(campaigns, null, 2), [ACTIONS]: JSON.stringify(actions, null, 2) });
  return { ontology, generated, campaigns, actions, semantics };
}

/** 两个引擎都换成某个发布和基准日的。有一个没起来，也等另一个有了结果再报错，不然接着换回去时两边会撞上。 */
async function switchEngines(stack: Stack, releaseId: number, asOf: string, database: string | undefined): Promise<void> {
  const ontology = ontologyDirectory(stack, releaseId);
  const results = await Promise.allSettled([
    startFuseki(stack.fuseki, ontology), startOntop(stack.ontop, ontology, runDirectory(stack, releaseId, asOf), database),
  ]);
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;
}

/** 切到某个发布和基准日。生成没有问题才动正在运行的 Fuseki 和 Ontop，它们没有起来就换回原来的。 */
export async function activate(client: Client, releaseId: number, asOf: string, stack = devStack): Promise<void> {
  // 停在半路，引擎是新的，记的还是原来的发布，推荐就会记错出处。所以 Ctrl+C 要等切换做完
  const hold = () => console.error('正在切换发布，做完才能停');
  await client.query('BEGIN');
  process.on('SIGINT', hold);
  try {
    // 锁住这一行：正在跑的批量先跑完，新来的评估等切换完
    await client.query('SELECT FROM app.active_run FOR UPDATE');
    const before = await currentRun(client);
    await prepare(client, releaseId, asOf, stack);
    try {
      await switchEngines(stack, releaseId, asOf, client.database);
    } catch (e) {
      const isSame = before?.releaseId === releaseId && before.asOf === asOf;
      // 原来的也起不来时，要报的仍是前面那个错
      if (before && !isSame) await switchEngines(stack, before.releaseId, before.asOf, client.database).catch(() => {});
      throw e;
    }
    await client.query(
      `INSERT INTO app.active_run (release_id, as_of) VALUES ($1, $2)
       ON CONFLICT (only_row) DO UPDATE SET release_id = excluded.release_id, as_of = excluded.as_of`,
      [releaseId, asOf],
    );
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    process.off('SIGINT', hold);
  }
}

/** 生效的是哪个发布和基准日。正在切换时会等到切换完。 */
export async function currentRun(client: Client): Promise<{ releaseId: number; asOf: string } | null> {
  const row = (await client.query<{ release_id: number; as_of: string }>('SELECT release_id, as_of FROM app.active_run FOR SHARE')).rows[0];
  return row ? { releaseId: row.release_id, asOf: row.as_of } : null;
}

/** 起用生效的那个发布和基准日。还没有生效过的，先把工作目录存成一个发布，这个发布没有经办和复核。 */
export async function resume(client: Client, asOf?: string, stack = devStack): Promise<void> {
  const current = await currentRun(client);
  const releaseId = current?.releaseId ?? (await saveFiles(client, null, stack, workingFiles())).id;
  await activate(client, releaseId, asOf ?? current?.asOf ?? (await datasetAsOf(client)), stack);
}

/** 正在运行的发布和基准日，以及为它生成的东西。 */
export type ActiveRun = {
  releaseId: number;
  asOf: string;
  /** 生成的规则、查询和清单在哪个目录。 */
  directory: string;
  /** Ontop 的查询地址。 */
  endpoint: string;
  campaigns: ManifestCampaign[];
  /** 能提交哪些动作。2026-12-30 以前的发布没有，是空的。 */
  actions: Action[];
};

/** 放在事务里调用，事务结束之前都不会被切换。 */
export async function activeRun(client: Client, stack = devStack): Promise<ActiveRun> {
  const current = await currentRun(client);
  if (!current) throw new Error('还没有生效的发布，先执行 pnpm stack:up');
  const directory = runDirectory(stack, current.releaseId, current.asOf);
  const read = (name: string): unknown => JSON.parse(readFileSync(join(directory, name), 'utf8'));
  return {
    ...current, directory, endpoint: stack.ontop.endpoint,
    campaigns: read('manifest.json') as ManifestCampaign[],
    // 升级之前生成的目录里没有这个文件
    actions: existsSync(join(directory, ACTIONS)) ? read(ACTIONS) as Action[] : [],
  };
}

/**
 * 在 stack 上另起一个 Ontop 跑某个发布和基准日，做完就停。生效的发布不变，正在运行的进程不受影响。
 * load 在起 Ontop 之前跑，返回业务数据在哪个库里；不写就是 client 连着的那个。
 */
export async function temporaryRun<T>(
  client: Client, releaseId: number, asOf: string, stack: Stack, work: (run: ActiveRun, semantics: Semantics) => Promise<T>,
  load: (semantics: Semantics) => Promise<string | undefined> = async () => client.database,
): Promise<T> {
  const { ontology, generated, campaigns, actions, semantics } = await prepare(client, releaseId, asOf, stack);
  await startOntop(stack.ontop, ontology, generated, await load(semantics));
  try {
    return await work({ releaseId, asOf, directory: generated, endpoint: stack.ontop.endpoint, campaigns, actions }, semantics);
  } finally {
    await stopJava(stack.ontop);
  }
}

/** 正在运行的发布里的全部文件。还没有生效过的发布时是空的。 */
export async function releasedFiles(client: Client): Promise<Files> {
  const { rows } = await client.query<{ files: Files }>('SELECT files FROM app.active_run JOIN app.rule_release USING (release_id)');
  return rows[0]?.files ?? {};
}

/** 工作目录和正在运行的发布相比，有哪些文件不一样。 */
export async function changedFiles(client: Client): Promise<string[]> {
  const [released, working] = [await releasedFiles(client), workingFiles()];
  return [...new Set([...Object.keys(released), ...Object.keys(working)])].filter((path) => released[path] !== working[path]).sort();
}
