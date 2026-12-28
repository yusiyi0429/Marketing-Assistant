// 模型调用的次数、token 数、费用和耗时，按用途和模型汇总。用法：pnpm llm:usage
import { connect } from '../src/db/client.ts';
import { summarizeCalls } from '../src/llm/calls.ts';
import { showCost } from '../src/llm/price.ts';

const client = await connect();
try {
  const rows = await summarizeCalls(client);
  console.table(rows.map((r) => ({
    用途: r.purpose, 模型: r.model, 次数: r.calls, 失败: r.failed,
    输入命中缓存: r.cacheHitTokens, 输入未命中: r.cacheMissTokens, 输出: r.outputTokens, 其中思考: r.reasoningTokens,
    费用: showCost(r.costUsd), 耗时中位数秒: r.medianMs / 1000, 耗时95分位秒: r.p95Ms / 1000,
  })));
} finally {
  await client.end();
}
