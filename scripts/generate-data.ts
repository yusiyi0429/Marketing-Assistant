// 生成合成数据，替换库里原有的业务表。
// 用法：pnpm data:generate [--customers 100000] [--seed 42] [--as-of 2026-12-28]
import { parseArgs } from 'node:util';
import { connect } from '../src/db/client.ts';
import { DEFAULT_DATASET, generate, summarize } from '../src/synth/generate.ts';
import { ontop, runningPid, startOntop, stopJava } from './processes.ts';

const { values } = parseArgs({
  options: {
    customers: { type: 'string', default: String(DEFAULT_DATASET.customers) },
    seed: { type: 'string', default: String(DEFAULT_DATASET.seed) },
    'as-of': { type: 'string', default: DEFAULT_DATASET.asOf },
  },
});
const options = { customers: Number(values.customers), seed: Number(values.seed), asOf: values['as-of'] };

const client = await connect();
try {
  const started = performance.now();
  await generate(client, options);
  console.log(`${JSON.stringify(options)}，用了 ${((performance.now() - started) / 1000).toFixed(1)} 秒`);
  console.table(await summarize(client));
} finally {
  await client.end();
}

// 产品类名有哪些取值，Ontop 只在启动时看一次
if (runningPid(ontop) !== null) {
  await stopJava(ontop);
  await startOntop();
  console.log('ontop 已重启');
}
