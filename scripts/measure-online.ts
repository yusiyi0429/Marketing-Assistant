// 量在线评估和证据查询的耗时，依次发出，不并发。用法：pnpm online:measure [--samples 500]
import { parseArgs } from 'node:util';
import { connect } from '../src/db/client.ts';
import { campaignsFor, evidence } from '../src/engine/evaluate.ts';
import { activeRun } from '../src/engine/release.ts';
import { recommend } from '../src/outreach/standing.ts';

const { values } = parseArgs({ options: { samples: { type: 'string', default: '500' } } });
const WARM_UP = 50; // 刚启动的 JVM 前几十次偏慢，不算在内

const client = await connect();
try {
  const run = await activeRun(client);
  const { rows } = await client.query<{ customer_id: string }>(
    'SELECT customer_id FROM customer ORDER BY hashint8extended(customer_id, 1) LIMIT $1', [Number(values.samples) + WARM_UP],
  );
  const measure = async (name: string, work: (customerId: string, i: number) => Promise<unknown>) => {
    const times: number[] = [];
    for (const [i, r] of rows.entries()) {
      const started = performance.now();
      await work(r.customer_id, i);
      if (i >= WARM_UP) times.push(performance.now() - started);
    }
    times.sort((a, b) => a - b);
    const at = (p: number) => Number(times[Math.ceil(p * times.length) - 1]!.toFixed(1));
    return { 内容: name, 次数: times.length, 中位毫秒: at(0.5), '95 分位毫秒': at(0.95), 最大毫秒: at(1) };
  };
  console.table([
    await measure('在线评估：一位客户能联系哪些活动', (id) => campaignsFor(run, id, 'contactableFor')),
    await measure('证据查询：一位客户、一个活动', (id, i) => evidence(run, id, run.campaigns[i % run.campaigns.length]!.campaign)),
    await measure('推荐：评估、排序、前 3 个的证据', (id) => recommend(client, id)),
  ]);
} finally {
  await client.end();
}
