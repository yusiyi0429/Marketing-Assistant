// 按脚本应答的假实现：第几次调用就回第几句。测试用，不花钱。
import type { Llm, LlmRequest } from './client.ts';

export function scripted(replies: string[]): { llm: Llm; requests: LlmRequest[] } {
  const requests: LlmRequest[] = [];
  const llm: Llm = async (request) => {
    const content = replies[requests.length];
    // 调用的人会接着往同一个 messages 里加，这里要留下当时的样子
    requests.push(structuredClone(request));
    if (content === undefined) throw new Error(`脚本里只有 ${replies.length} 句，这是第 ${requests.length} 次调用`);
    return {
      message: { role: 'assistant', content, refusal: null }, complete: true, ms: 0,
      usage: { cacheHitTokens: 0, cacheMissTokens: 0, outputTokens: 0, reasoningTokens: 0, costUsd: 0 },
    };
  };
  return { llm, requests };
}
