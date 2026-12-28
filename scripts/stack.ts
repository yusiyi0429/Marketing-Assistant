// 起停三个本地进程。用法：pnpm stack:up | stack:down | stack:status
import { connect } from '../src/db/client.ts';
import { DEFAULT_DATASET, generate } from '../src/synth/generate.ts';
import { FUSEKI_PORT, ONTOP_PORT, PG } from '../src/config.ts';
import {
  fuseki, ontop, postgresRunning, probe, runningPid, startJava, startOntop, startPostgres, stopJava, stopPostgres,
} from './processes.ts';

/** 库是空的就先装一份默认规模的数据：Ontop 启动时要读表结构和产品类名。 */
async function ensureDataset(): Promise<void> {
  const client = await connect();
  try {
    const { rows } = await client.query<{ ready: boolean }>("SELECT to_regclass('app.dataset_info') IS NOT NULL AS ready");
    if (rows[0]!.ready) return;
    console.log(`库里还没有数据，按默认参数生成：${JSON.stringify(DEFAULT_DATASET)}`);
    await generate(client, DEFAULT_DATASET);
  } finally {
    await client.end();
  }
}

async function status(): Promise<boolean> {
  const services = [
    { name: 'postgres', port: PG.port, up: postgresRunning() },
    { name: 'fuseki', port: FUSEKI_PORT, up: runningPid(fuseki) !== null && (await probe(fuseki)) },
    { name: 'ontop', port: ONTOP_PORT, up: runningPid(ontop) !== null && (await probe(ontop)) },
  ];
  for (const s of services) console.log(`${s.up ? '运行中' : '未运行'}  ${s.name.padEnd(8)}  127.0.0.1:${s.port}`);
  return services.every((s) => s.up);
}

const command = process.argv[2];
if (command === 'up') {
  await startPostgres();
  await ensureDataset();
  const [fusekiMs, ontopMs] = await Promise.all([startJava(fuseki), startOntop()]);
  if (fusekiMs !== null) console.log(`fuseki 启动用了 ${fusekiMs} 毫秒`);
  if (ontopMs !== null) console.log(`ontop 启动用了 ${ontopMs} 毫秒`);
  if (!(await status())) process.exitCode = 1;
} else if (command === 'down') {
  await Promise.all([stopJava(ontop), stopJava(fuseki)]);
  stopPostgres();
  await status();
} else if (command === 'status') {
  if (!(await status())) process.exitCode = 1;
} else {
  console.error('用法：node scripts/stack.ts up | down | status');
  process.exitCode = 2;
}
