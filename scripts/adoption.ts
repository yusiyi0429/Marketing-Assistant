// 采纳率汇总：客户经理的反馈按活动和规则算，按现在的优先级从高到低列。用法：pnpm feedback:adoption
import { OUTCOMES } from '../src/api.ts';
import { adoption } from '../src/audit/adoption.ts';
import { connect } from '../src/db/client.ts';
import { activeRun } from '../src/engine/release.ts';

const client = await connect();
try {
  const { rows, recorded, calls, from, to } = await adoption(client);
  if (from === null || to === null) {
    console.log('还没有反馈');
  } else {
    const counted = rows.reduce((sum, r) => sum + r.accepted + r.declined + r.callback + r.not_mentioned, 0);
    const { campaigns } = await activeRun(client);
    const current = (name: string) => campaigns.find((c) => c.campaign === name);
    console.log(`${from.toLocaleString('zh-CN')} 到 ${to.toLocaleString('zh-CN')}，${calls} 次谈话记了 ${recorded} 条反馈。同一次里一个活动只算最后一条，算进来 ${counted} 条`);
    console.table(rows.toSorted((a, b) => (current(b.campaign)?.priority ?? 0) - (current(a.campaign)?.priority ?? 0)).map((r) => ({
      活动: `${current(r.campaign)?.label ?? '已经不在正在运行的发布里'}（${r.campaign}）`, 规则: `${r.rule} 第 ${r.version} 版`, 优先级: current(r.campaign)?.priority,
      [OUTCOMES.accepted]: r.accepted, [OUTCOMES.declined]: r.declined, [OUTCOMES.callback]: r.callback, [OUTCOMES.not_mentioned]: r.not_mentioned,
      采纳率: r.rate === null ? '没有提到过' : `${(r.rate * 100).toFixed(0)}%`,
    })));
    console.log('采纳率 = 采纳 ÷（采纳 + 婉拒 + 约时间），未提及的不算');
    console.log('开发库里的反馈都是开发时点的，不是真实的谈话。这张表只说明汇总算得对，不能拿来调整优先级');
  }
} finally {
  await client.end();
}
