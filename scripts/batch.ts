// 用正在运行的发布和基准日批量圈客，结果写进 app.match，接着做规则体检。用法：pnpm batch:run
import { connect } from '../src/db/client.ts';
import { runBatch } from '../src/engine/batch.ts';
import { activeRun } from '../src/engine/release.ts';
import { checkHealth, type Finding } from '../src/rules/health.ts';

const client = await connect();
try {
  const started = performance.now();
  const run = await runBatch(client);
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  const { campaigns } = await activeRun(client);
  const label = (name: string) => campaigns.find((c) => c.campaign === name)!.label;

  console.table(Object.entries(run.counts).map(([campaign, customers]) => ({ 活动: label(campaign), 名字: campaign, 人数: customers })));
  const total = Object.values(run.counts).reduce((a, b) => a + b, 0);
  console.log(`发布 ${run.releaseId}，基准日 ${run.asOf}，${Object.keys(run.counts).length} 个活动共 ${total} 人次，用了 ${seconds} 秒，校验和 ${run.checksum}`);

  const describe: Record<Finding['kind'], string> = {
    nobody: '圈不到人', everybody: '圈了全部客户', identical: '圈的人完全相同', overlap: '在同一个互斥组，人群有重叠',
  };
  const findings = await checkHealth(client, run.runId, campaigns);
  console.log(findings.length === 0 ? '规则体检没有发现' : '规则体检：');
  for (const f of findings) console.log(`  ${f.campaigns.map(label).join(' 和 ')}：${describe[f.kind]}${f.kind === 'nobody' ? '' : `，${f.customers} 人`}`);
} finally {
  await client.end();
}
