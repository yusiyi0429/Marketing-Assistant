// 给模型调用设上限：次数或者费用到了，就不再调用。跑之前说好的数，靠它保证不超。
import type { Llm } from './client.ts';

/**
 * 到了上限以后的调用都抛错，不发请求。
 * 正在跑的还不知道要花多少，按目前最贵的一次预留。所以要先单独跑完一次，再同时跑，不然预留的是 0。
 */
export function limited(llm: Llm, { calls: maxCalls, usd: maxUsd }: { calls: number; usd: number }): Llm {
  let [calls, usd, running, dearest] = [0, 0, 0, 0];
  return async (request, signal) => {
    if (calls >= maxCalls) throw new Error(`已经调用 ${calls} 次，到了上限`);
    if (usd + dearest * (running + 1) > maxUsd) throw new Error(`已经花了 ${usd.toFixed(4)} 美元，还有 ${running} 次在跑，再调一次可能超过 ${maxUsd} 美元`);
    calls += 1;
    running += 1;
    try {
      const reply = await llm(request, signal);
      const cost = reply.usage.costUsd ?? 0;
      usd += cost;
      dearest = Math.max(dearest, cost);
      return reply;
    } finally {
      running -= 1;
    }
  };
}
