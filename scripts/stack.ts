// 起停三个本地进程。用法：pnpm stack:up | stack:down | stack:status
import type { Client } from 'pg';
import { connect, createAppTables } from '../src/db/client.ts';
import { DEFAULT_DATASET, generate } from '../src/synth/generate.ts';
import { PG } from '../src/config.ts';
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
  await ensureDataset(client);
  // PostgreSQL 重启过，Ontop 手里的连接就全断了，而且不会自己恢复
  if (!postgresRestarted && (await currentRun(client)) && (await isUp(fuseki)) && (await isUp(ontop))) return;
  const started = performance.now();
  await resume(client);
  console.log(`生成规则、启动 fuseki 和 ontop 用了 ${((performance.now() - started) / 1000).toFixed(1)} 秒`);
}

async function printRun(client: Client): Promise<void> {
  const run = await currentRun(client);
  if (!run) return console.log('还没有生效的发布');
  console.log(`发布 ${run.releaseId}，基准日 ${run.asOf}`);
  const changed = await changedFiles(client);
  if (changed.length > 0) console.log(`工作目录里有 ${changed.length} 个文件和这个发布不同，要生效先执行 pnpm release:create --by <经办> --reviewed-by <复核> --use：\n  ${changed.join('\n  ')}`);
}

async function status(): Promise<boolean> {
  const services = [
    { name: 'postgres', port: PG.port, up: postgresRunning() },
    { ...fuseki, up: await isUp(fuseki) },
    { ...ontop, up: await isUp(ontop) },
  ];
  for (const s of services) console.log(`${s.up ? '运行中' : '未运行'}  ${s.name.padEnd(8)}  127.0.0.1:${s.port}`);
  return services.every((s) => s.up);
}

async function withClient(work: (client: Client) => Promise<void>): Promise<void> {
  const client = await connect();
  try {
    await createAppTables(client);
    await work(client);
  } finally {
    await client.end();
  }
}

const command = process.argv[2];
if (command === 'up') {
  const restarted = await startPostgres();
  await withClient((client) => up(client, restarted));
  if (!(await status())) process.exitCode = 1;
  await withClient(printRun);
} else if (command === 'down') {
  await Promise.all([stopJava(ontop), stopJava(fuseki)]);
  stopPostgres();
  await status();
} else if (command === 'status') {
  if (!(await status())) process.exitCode = 1;
  if (postgresRunning()) await withClient(printRun);
} else {
  console.error('用法：node scripts/stack.ts up | down | status');
  process.exitCode = 2;
}
