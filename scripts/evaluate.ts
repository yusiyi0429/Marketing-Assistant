// 看一位客户该推荐什么，或者某个活动为什么不适合、不能联系。
// 用法：pnpm customer:evaluate <客户号> [--campaign PensionWeek] [--top 3]
import { parseArgs } from 'node:util';
import { heldBy } from '../src/agents/fixed-reply.ts';
import { connect } from '../src/db/client.ts';
import type { Status } from '../src/engine/evidence.ts';
import { explain, type Explanation } from '../src/engine/evaluate.ts';
import { recommend } from '../src/outreach/standing.ts';

const { values, positionals: [customerId] } = parseArgs({
  allowPositionals: true,
  options: { campaign: { type: 'string' }, top: { type: 'string', default: '3' } },
});

const STATUS: Record<Status, string> = { met: '满足　', not_met: '不满足', no_data: '缺数据' };
function print({ label, campaign, conditions }: Explanation, title: string): void {
  console.log(`${title}${label}（${campaign}）`);
  for (const c of conditions) console.log(`   ${STATUS[c.status]}  ${c.text}${c.shown === null ? '' : `  →  ${c.shown}`}    [${c.id}]`);
}

const client = await connect();
try {
  if (customerId === undefined || !/^\d+$/.test(customerId)) throw new Error('用法：pnpm customer:evaluate <客户号> [--campaign PensionWeek] [--top 3]，客户号只能是数字');
  const { rowCount } = await client.query('SELECT FROM customer WHERE customer_id = $1', [customerId]);
  if (!rowCount) throw new Error(`没有客户 ${customerId}`);
  if (values.campaign !== undefined) {
    const e = await explain(client, customerId, values.campaign);
    print(e, e.contactable ? '能联系：' : e.suitable ? '适合，但不能主动联系：' : '不适合：');
  } else {
    const { asOf, release, items, suppressed } = await recommend(client, customerId, Number(values.top));
    console.log(`客户 ${customerId}，发布 ${release}，基准日 ${asOf}，推荐 ${items.length} 个活动`);
    for (const item of items) print(item, `${item.rank}. `);
    for (const s of suppressed) console.log(`能联系但不推：${s.label}（${s.campaign}），${heldBy(s)}`);
  }
} finally {
  await client.end();
}
