// 起停三个本地进程。数据库用现成的（写了 DB_HOST）时，只起停另外两个；引擎在别的容器里时，请那边的看护起停。
// 用法：pnpm stack:up | stack:down | stack:status
import type { Client } from 'pg';
import { connect, createAppTables } from '../src/db/client.ts';
import { DEFAULT_DATASET, generate } from '../src/synth/generate.ts';
import { PG, PG_EXTERNAL } from '../src/config.ts';
import { devStack, isUp, postgresRunning, startPostgres, stopJava, stopPostgres } from '../src/engine/processes.ts';
import { changedFiles, currentRun, resume } from '../src/engine/release.ts';

const { fuseki, ontop } = devStack;

/** 库是空的就先装一份默认规模的数据：Ontop 启动时要读表结构和产品类名。 */
async function ensureDataset(client: Client): Promise<void> {
  if ((await client.query('SELECT FROM app.dataset_info')).rowCount) return;
  console.log(`库里还没有数据，按默认参数生成：${JSON.stringify(DEFAULT_DATASET)}`);
  await generate(client, DEFAULT_DATASET);
}

async function up(client: Client, postgresRestarted: boolean): Promise<void> {
  await createAppTables(client);
  await ensureDataset(client);
  // 引擎在别的容器里时总要重新换一遍：它们用着的文件，可能是上一版应用生成的
  const isReady = fuseki.keeper === undefined && (await currentRun(client)) && (await isUp(fuseki)) && (await isUp(ontop));
  // PostgreSQL 重启过，Ontop 手里的连接就全断了，而且不会自己恢复
  if (isReady && !postgresRestarted) return;
  const started = performance.now();
  await resume(client);
  console.log(`生成规则、启动 fuseki 和 ontop 用了 ${((performance.now() - started) / 1000).toFixed(1)} 秒`);
}

/** 只看不改：旧库缺的表和列由 up 和起服务的时候补。 */
async function printRun(client: Client): Promise<void> {
  const { rows } = await client.query<{ ready: boolean }>("SELECT to_regclass('app.active_run') IS NOT NULL AS ready");
  const run = rows[0]!.ready ? await currentRun(client) : null;
  if (!run) return console.log('还没有生效的发布');
  console.log(`发布 ${run.releaseId}，基准日 ${run.asOf}`);
  const changed = await changedFiles(client);
  if (changed.length > 0) console.log(`工作目录里有 ${changed.length} 个文件和这个发布不同，要生效先执行 pnpm release:create --by <经办> --reviewed-by <复核> --use：\n  ${changed.join('\n  ')}`);
}

/** 自己起的看进程，现成的只能连一下试试。 */
const postgresUp = async (): Promise<boolean> =>
  (PG_EXTERNAL ? connect().then((client) => client.end().then(() => true), () => false) : postgresRunning());

async function status(): Promise<boolean> {
  const services = [
    { name: 'postgres', host: PG.host, port: PG.port, up: await postgresUp() },
    { ...fuseki, up: await isUp(fuseki) },
    { ...ontop, up: await isUp(ontop) },
  ];
  for (const s of services) console.log(`${s.up ? '运行中' : '未运行'}  ${s.name.padEnd(8)}  ${s.host}:${s.port}`);
  return services.every((s) => s.up);
}

async function withClient(work: (client: Client) => Promise<void>): Promise<void> {
  const client = await connect();
  try {
    await work(client);
  } finally {
    await client.end();
  }
}

const command = process.argv[2];
if (command === 'up') {
  const restarted = PG_EXTERNAL ? false : await startPostgres();
  await withClient((client) => up(client, restarted));
  if (!(await status())) process.exitCode = 1;
  await withClient(printRun);
} else if (command === 'down') {
  await Promise.all([stopJava(ontop), stopJava(fuseki)]);
  if (!PG_EXTERNAL) stopPostgres();
  await status();
} else if (command === 'status') {
  if (!(await status())) process.exitCode = 1;
  if (await postgresUp()) await withClient(printRun);
} else {
  console.error('用法：node scripts/stack.ts up | down | status');
  process.exitCode = 2;
}
