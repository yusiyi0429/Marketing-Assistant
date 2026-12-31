// 给模型调用设上限：次数或者费用到了，就不再调用。跑之前说好的数，靠它保证不超。
import { MAX_TOKENS, type Llm, type LlmRequest } from './client.ts';
import { costOf } from './price.ts';

/** 这一次最多花多少：输出写满，输入一点缓存都没有命中，一个字最多算两个 token。 */
function dearest({ model, messages, tools }: LlmRequest): number {
  const cost = costOf(model, { cacheHitTokens: 0, cacheMissTokens: 2 * JSON.stringify([messages, tools]).length, outputTokens: MAX_TOKENS, reasoningTokens: 0 }, new Date());
  if (cost === null) throw new Error(`不知道单价：${model}，没法保证不超过上限`);
  return cost;
}

/**
 * 到了上限以后的调用都抛错，不发请求。
 * 正在跑的还不知道要花多少，按最多的预留。不能照前面花过的估：同样的问题，后一次可以比前一次贵四成。
 */
export function limited(llm: Llm, { calls: maxCalls, usd: maxUsd }: { calls: number; usd: number }): Llm {
  let [calls, usd, reserved] = [0, 0, 0];
  return async (request, signal) => {
    const most = dearest(request);
    if (calls >= maxCalls) throw new Error(`已经调用 ${calls} 次，到了上限`);
    if (usd + reserved + most > maxUsd) throw new Error(`已经花了 ${usd.toFixed(4)} 美元，正在跑的最多还要 ${reserved.toFixed(4)}，再调一次最多 ${most.toFixed(4)}，可能超过 ${maxUsd} 美元`);
    calls += 1;
    reserved += most;
    try {
      const reply = await llm(request, signal);
      usd += reply.usage.costUsd ?? 0;
      return reply;
    } finally {
      reserved -= most;
    }
  };
}
