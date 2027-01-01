// 发布和运行。发布是本体、口径、函数、动作四样文件的一份快照，一个发布加一个基准日就是一次运行。
// 引擎只从发布运行，切换发布或基准日都要重新生成、重启 Fuseki 和 Ontop。约定见实施计划第 9.1 节。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { Client } from 'pg';
import { compileActions, type Action } from '../actions/compile.ts';
import { rehearse } from '../actions/submit.ts';
import { ROOT } from '../config.ts';
import { assertDate } from '../dates.ts';
import { docProblems } from '../quality/docs.ts';
import { absentClasses } from '../quality/products.ts';
import { lostQuotes } from '../quality/quotes.ts';
import { looseSegments } from '../quality/segments.ts';
import { slowCampaigns, TIME_LIMIT } from '../quality/speed.ts';
import { Rejected } from '../rejected.ts';
import { compileRules } from '../rules/compile.ts';
import { generate, relationIn, type ManifestCampaign } from '../rules/generate.ts';
import { parseRules, RuleProblems, type RuleSet } from '../rules/load.ts';
import { loadSemantics, type Semantics } from '../semantic/semantics.ts';
import { datasetAsOf } from '../synth/generate.ts';
import { devStack, startFuseki, startOntop, stopJava, type Stack } from './processes.ts';

/** 路径（相对仓库根目录）到全文。 */
export type Files = Record<string, string>;

function readFiles(directory: string, root = ROOT): Files {
  const paths = readdirSync(join(root, directory), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && !e.name.startsWith('.'))
    .map((e) => relative(root, join(e.parentPath, e.name)));
  return Object.fromEntries(paths.sort().map((path) => [path, readFileSync(join(root, path), 'utf8')]));
}

function writeFiles(directory: string, files: Files): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(directory, path)), { recursive: true });
    writeFileSync(join(directory, path), content);
  }
}

/** 工作目录里要存进发布的全部文件。 */
export const workingFiles = (root = ROOT): Files =>
  ({ ...readFiles('ontology', root), ...readFiles('rules', root), ...readFiles('functions', root), ...readFiles('actions', root) });
/** 工作目录里的活动文档。不进发布，存的时候核对出处和引文用。 */
export const workingDocs = (root = ROOT): Files => readFiles('campaign_docs', root);

/** 工作目录里的函数。起草出来的口径要放进工作目录，引用对着这里的写。 */
export const workingFunctions = (): RuleSet['functions'] => parseRules(readFiles('functions')).functions;

const hashOf = (files: Files): string => createHash('sha256').update(JSON.stringify(Object.entries(files).sort())).digest('hex');

/** 读过的本体，按内容记着。 */
const loaded = new Map<string, Promise<Semantics>>();
let lastRead: Promise<unknown> = Promise.resolve();

/**
 * 临时起一个 Fuseki 把这份文件里的本体读出来，读完就停。正在运行的那个装的是已经生效的发布。
 * 端口只有一个，同时来的排队；内容一样的只读一次。
 */
export function semanticsOf(stack: Stack, files: Files): Promise<Semantics> {
  const ontology = Object.fromEntries(Object.entries(files).filter(([path]) => path.startsWith('ontology/')));
  const key = hashOf(ontology);
  const known = loaded.get(key);
  if (known) return known;
  const semantics = lastRead.then(async () => {
    const directory = join(stack.releases, 'checking');
    rmSync(directory, { recursive: true, force: true });
    writeFiles(directory, ontology);
    try {
      await startFuseki(stack.checker, join(directory, 'ontology'));
      return await loadSemantics(stack.checker.endpoint);
    } finally {
      await stopJava(stack.checker);
      rmSync(directory, { recursive: true, force: true });
    }
  });
  loaded.set(key, semantics);
  lastRead = semantics.catch(() => loaded.delete(key)); // 没有读成的下次再读
  return semantics;
}

export type Signatures = { createdBy: string; reviewedBy: string };

/** 把工作目录存成一个发布，要有经办和复核两个人。检查全部通过才存；内容和已有的发布相同，就用已有的。limit 是一个活动最多试跑多少毫秒。 */
export async function createRelease(client: Client, names: Signatures, stack = devStack, files = workingFiles(), limit = TIME_LIMIT): Promise<{ id: number; isNew: boolean }> {
  const signed = { createdBy: names.createdBy.trim(), reviewedBy: names.reviewedBy.trim() };
  if (signed.createdBy === '' || signed.reviewedBy === '') throw new Error('发布要写明经办和复核');
  if (signed.createdBy === signed.reviewedBy) throw new Error('经办和复核不能是同一个人');
  return saveFiles(client, signed, stack, files, limit);
}

/** limit 是空的就不试跑。 */
async function saveFiles(client: Client, names: Signatures | null, stack: Stack, files: Files, limit: number | null): Promise<{ id: number; isNew: boolean }> {
  await checkFiles(client, stack, files, workingDocs());
  await client.query('BEGIN');
  try {
    await currentRun(client); // 试跑的时候不能换掉业务表：查询等着换完，会被当成跑得慢
    const id = await insertRelease(client, files, { createdBy: names?.createdBy ?? null, reviewedBy: names?.reviewedBy ?? null, against: null });
    if (id !== null && limit !== null) await trialRun(client, id, await datasetAsOf(client), { ...stack, ontop: stack.trial }, limit, async () => {});
    await client.query('COMMIT');
    return id === null ? { id: (await releaseWith(client, files))!, isNew: false } : { id, isNew: true };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  }
}

/** 存发布之前的全部检查，有问题就抛出 RuleProblems。动作要照着写一遍再撤销，会自己开一个事务，所以不能放在别的事务里调用。 */
export async function checkFiles(client: Client, stack: Stack, files: Files, docs: Files): Promise<void> {
  const semantics = await semanticsOf(stack, files);
  const parsed = parseRules(files, { forRelease: true });
  const rules = compileRules(parsed, semantics, docs);
  const absent = await absentClasses(client, parsed, files, semantics);
  const asOf = await datasetAsOf(client);
  const { campaigns } = generate(rules, semantics.vocabulary.enumValues, asOf);
  const refused = await rehearse(client, compileActions(files, semantics), { campaigns, asOf });
  const problems = [
    ...docProblems(semantics.campaigns, docs),
    ...lostQuotes(files, docs),
    ...looseSegments(rules),
    ...absent,
    ...refused.map(({ action, message }) => ({ file: `actions/${action}.yaml`, line: null, at: 'effects', message: `照着写了一遍，数据库不接受：${message}` })),
  ];
  if (problems.length > 0) throw new RuleProblems(problems);
}

/** 存成一个发布。内容和已有的发布相同时不存，返回空。against 是提交时正在运行的那个，命令行存的是空的。 */
export async function insertRelease(
  client: Client, files: Files, { createdBy, reviewedBy, against }: { createdBy: string | null; reviewedBy: string | null; against: number | null },
): Promise<number | null> {
  const { rows } = await client.query<{ release_id: number }>(
    `INSERT INTO app.rule_release (content_hash, files, created_by, reviewed_by, against) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (content_hash) DO NOTHING RETURNING release_id`,
    [hashOf(files), files, createdBy, reviewedBy, against],
  );
  return rows[0]?.release_id ?? null;
}

/** 内容和这份文件相同的发布。 */
export async function releaseWith(client: Client, files: Files): Promise<number | null> {
  const { rows } = await client.query<{ release_id: number }>('SELECT release_id FROM app.rule_release WHERE content_hash = $1', [hashOf(files)]);
  return rows[0]?.release_id ?? null;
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
  const semantics = await semanticsOf(stack, release.files);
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
    const { rows: [release] } = await client.query<{ unreviewed: boolean }>(
      'SELECT created_by IS NOT NULL AND reviewed_by IS NULL AS unreviewed FROM app.rule_release WHERE release_id = $1', [releaseId]);
    if (release?.unreviewed) throw new Rejected(409, `发布 ${releaseId} 还没有复核完，不能启用`);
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
  // 第一个不试跑：内容就是仓库里的，机器慢的时候因为超时起不来，就没有办法修了
  const releaseId = current?.releaseId ?? (await saveFiles(client, null, stack, workingFiles(), null)).id;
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

/**
 * 刚存下、还没有提交的发布，在 stack 上临时起一个 Ontop，每个活动限时试跑一遍，有跑不完的就抛出 RuleProblems；都跑得完，接着做 work。
 * 展开的文件用完就删。
 */
export async function trialRun<T>(
  client: Client, releaseId: number, asOf: string, stack: Stack, limit: number, work: (run: ActiveRun, semantics: Semantics) => Promise<T>,
): Promise<T> {
  try {
    return await temporaryRun(client, releaseId, asOf, stack, async (run, semantics) => {
      const trial = { directory: run.directory, relation: relationIn(run.campaigns, 'contactableFor') };
      const slow = await slowCampaigns(client, stack.ontop, trial, semantics.campaigns, limit);
      if (slow.length > 0) throw new RuleProblems(slow);
      return work(run, semantics);
    });
  } finally {
    rmSync(join(stack.releases, String(releaseId)), { recursive: true, force: true });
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
