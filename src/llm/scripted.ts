// 按脚本应答的假实现：第几次调用就回第几句。测试用，不花钱。
import type { ChatCompletionMessage } from 'openai/resources';
import type { Llm, LlmRequest } from './client.ts';

/** 一句回复，几个工具调用，或者一次失败。 */
export type Line = string | { calls: [name: string, args: unknown][] } | Error;

export const messageOf = (line: Exclude<Line, Error>, turn: number): ChatCompletionMessage => (typeof line === 'string'
  ? { role: 'assistant', content: line, refusal: null }
  : {
    role: 'assistant', content: '', refusal: null,
    tool_calls: line.calls.map(([name, args], i) => ({ id: `call_${turn}_${i}`, type: 'function', function: { name, arguments: JSON.stringify(args) } })),
  });

export function scripted(lines: Line[]): { llm: Llm; requests: LlmRequest[] } {
  const requests: LlmRequest[] = [];
  const llm: Llm = async (request) => {
    const line = lines[requests.length];
    // 调用的人会接着往同一个 messages 里加，这里要留下当时的样子
    requests.push(structuredClone(request));
    if (line === undefined) throw new Error(`脚本里只有 ${lines.length} 句，这是第 ${requests.length} 次调用`);
    if (line instanceof Error) throw line;
    return {
      message: messageOf(line, requests.length), complete: true, ms: 0,
      usage: { cacheHitTokens: 0, cacheMissTokens: 0, outputTokens: 0, reasoningTokens: 0, costUsd: 0 },
    };
  };
  return { llm, requests };
}
