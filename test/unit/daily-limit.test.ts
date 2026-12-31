// 服务每天的费用上限：花过的从库里查，正在跑的按最多的预留。不联网。
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Llm, LlmRequest } from '../../src/llm/client.ts';
import { dailyLimited, OverBudget } from '../../src/llm/limit.ts';

const request: LlmRequest = { purpose: 'assistant', model: 'deepseek-flash', messages: [{ role: 'user', content: '问' }], thinking: false, json: false };

/** 每次花 cost，花过的记在 spent 里，和真的一样先记下再返回。 */
function costing(cost: number, before = 0) {
  const state = { spent: before, calls: 0 };
  const llm: Llm = async () => {
    state.calls += 1;
    await Promise.resolve();
    state.spent += cost;
    return { message: { role: 'assistant', content: '答', refusal: null }, complete: true, ms: 0, usage: { cacheHitTokens: 0, cacheMissTokens: 0, outputTokens: 0, reasoningTokens: 0, costUsd: cost } };
  };
  return { state, llm };
}

beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-12-28T19:00:00Z'), toFake: ['Date'] }); }); // 谷时，一次最多约 0.04 美元
afterEach(() => { vi.useRealTimers(); });

test('没到上限照常调用；到了就不发请求；第二天又能用', async () => {
  const { state, llm } = costing(0.03);
  const capped = dailyLimited(llm, 0.1, async () => state.spent);
  await capped(request);
  await capped(request);
  await capped(request);
  await expect(capped(request)).rejects.toThrow(OverBudget);
  expect(state.calls).toBe(3);
  state.spent = 0;
  await capped(request);
  expect(state.calls).toBe(4);
});

test('重启之前花过的也算', async () => {
  const { state, llm } = costing(0.01, 0.09);
  await expect(dailyLimited(llm, 0.1, async () => state.spent)(request)).rejects.toThrow(OverBudget);
  expect(state.calls).toBe(0);
});

test('同时来很多个，合起来也不超', async () => {
  const { state, llm } = costing(0.039);
  const capped = dailyLimited(llm, 0.1, async () => state.spent);
  await Promise.allSettled(Array.from({ length: 9 }, () => capped(request)));
  expect(state.spent).toBeLessThanOrEqual(0.1);
  // 预留的都放开了：花过的清零以后还能调
  state.spent = 0;
  await capped(request);
});

test('调用失败，预留的也放开，原来的错照样抛出', async () => {
  const failing = dailyLimited(async () => { throw new Error('500'); }, 0.05, async () => 0);
  for (let i = 0; i < 3; i++) await expect(failing(request)).rejects.toThrow('500');
});
