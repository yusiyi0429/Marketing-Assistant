// 给模型调用设上限，到了就不再调用：limited 管一次运行，跑之前说好的数靠它保证不超；dailyLimited 管服务的每一天。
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

/** 今天的费用到上限了，没有发请求，所以 app.llm_call 里也没有记。 */
export class OverBudget extends Error {}

/**
 * 每天的费用上限。花过多少每次现查，重启了也接着算；正在跑的按最多的预留，理由同上。
 * 失败的调用不知道花了多少，没有算进去。
 */
export function dailyLimited(llm: Llm, maxUsd: number, spentToday: () => Promise<number>): Llm {
  let reserved = 0;
  return async (request, signal) => {
    const most = dearest(request);
    reserved += most; // 先占上再查，同时来的才看得见彼此
    try {
      const spent = await spentToday();
      if (spent + reserved > maxUsd) throw new OverBudget(`今天已经花了 ${spent.toFixed(4)} 美元，再调一次可能超过 ${maxUsd} 美元`);
      return await llm(request, signal);
    } finally {
      reserved -= most;
    }
  };
}
