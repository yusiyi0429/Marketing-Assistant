// 模型适配层：请求里写了什么，用量和费用怎么算，成败都有记录。用假的 fetch，不联网。
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { deepseek, type LlmCall, type LlmRequest } from '../../src/llm/client.ts';
import { costOf, showCost, sumCost } from '../../src/llm/price.ts';

const OFF_PEAK = new Date('2026-12-28T19:00:00Z'); // 北京时间周二 3 点
const PEAK = new Date('2026-12-29T02:00:00Z'); // 北京时间周二 10 点

const reply = (content: string, finishReason = 'stop') => ({
  id: '1', object: 'chat.completion', created: 0, model: 'deepseek-flash', system_fingerprint: 'fp_1',
  choices: [{ index: 0, finish_reason: finishReason, message: { role: 'assistant', content, reasoning_content: '想了想' } }],
  usage: {
    prompt_tokens: 1200, prompt_cache_hit_tokens: 1000, prompt_cache_miss_tokens: 200,
    completion_tokens: 300, total_tokens: 1500, completion_tokens_details: { reasoning_tokens: 250 },
  },
});
const request: LlmRequest = { purpose: 'draft', model: 'deepseek-flash', messages: [{ role: 'user', content: '输出 json' }], thinking: true, json: true };

/** 接到假服务上的模型，连同它发出的请求和留下的记录。 */
function connected(status: number, body: object) {
  const sent: { url: string; headers: Headers; body: unknown }[] = [];
  const calls: LlmCall[] = [];
  const llm = deepseek(async (call) => void calls.push(call), {
    maxRetries: 0,
    fetch: async (url, init) => {
      sent.push({ url: String(url), headers: new Headers(init!.headers), body: JSON.parse(init!.body as string) });
      return Response.json(body, { status });
    },
  });
  return { llm, sent, calls };
}

beforeEach(() => {
  vi.stubEnv('DEEPSEEK_API_KEY', 'test-key');
  vi.useFakeTimers({ now: OFF_PEAK, toFake: ['Date'] });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('请求', () => {
  test('思考模式，只输出 JSON', async () => {
    const { llm, sent } = connected(200, reply('{}'));
    await llm(request);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe('https://api.deepseek.com/chat/completions');
    expect(sent[0]!.headers.get('authorization')).toBe('Bearer test-key');
    expect(sent[0]!.body).toEqual({
      model: 'deepseek-flash', messages: request.messages, max_tokens: 65_536, thinking: { type: 'enabled' }, response_format: { type: 'json_object' },
    });
  });

  test('关掉思考，带工具', async () => {
    const { llm, sent } = connected(200, reply('', 'tool_calls'));
    const tools = [{ type: 'function' as const, function: { name: 'recommend', parameters: { type: 'object', properties: {} } } }];
    expect((await llm({ ...request, thinking: false, json: false, tools })).complete).toBe(true);
    expect(sent[0]!.body).toEqual({ model: 'deepseek-flash', messages: request.messages, max_tokens: 65_536, thinking: { type: 'disabled' }, tools });
  });

  test('给 OpenAI 用的环境变量不会发给 DeepSeek', async () => {
    const other = { OPENAI_API_KEY: 'other-1', OPENAI_ADMIN_KEY: 'other-2', OPENAI_ORG_ID: 'other-3', OPENAI_PROJECT_ID: 'other-4', OPENAI_CUSTOM_HEADERS: 'x-gateway: other-5' };
    for (const [name, value] of Object.entries(other)) vi.stubEnv(name, value);
    const { llm, sent } = connected(200, reply('{}'));
    await llm(request);
    expect(sent[0]!.url).toMatch(/^https:\/\/api\.deepseek\.com\//);
    expect([...sent[0]!.headers].filter(([, value]) => value.includes('other-'))).toEqual([]);
  });

  test('密钥里混进了别的字符：说清楚怎么办，不把密钥写进报错', () => {
    for (const key of ['sk-abc\nsk-def', 'sk-abc def', 'sk-abc（测试）']) {
      vi.stubEnv('DEEPSEEK_API_KEY', key);
      expect(() => deepseek(async () => {})).toThrow(/^(?!.*sk-).*\.env\.local/s);
    }
  });

  test('没有密钥时说清楚怎么办', () => {
    vi.stubEnv('DEEPSEEK_API_KEY', '');
    expect(() => deepseek(async () => {})).toThrow('.env.local');
  });
});

describe('用量和记录', () => {
  test('成功的调用记下 token 数、费用和服务端配置', async () => {
    const { llm, calls } = connected(200, reply('{"a":1}'));
    const { message, complete, usage } = await llm(request);
    expect(message.content).toBe('{"a":1}');
    expect(complete).toBe(true);
    // 1000 × 0.003 + 200 × 0.15 + 300 × 0.6，每百万
    expect(usage).toEqual({ cacheHitTokens: 1000, cacheMissTokens: 200, outputTokens: 300, reasoningTokens: 250, costUsd: expect.closeTo(0.000213, 9) });
    expect(calls).toEqual([{ purpose: 'draft', model: 'deepseek-flash', fingerprint: 'fp_1', startedAt: OFF_PEAK, ms: expect.any(Number), usage, error: null }]);
  });

  test('到了长度上限的，内容算不完整', async () => {
    const { llm } = connected(200, reply('{"a":', 'length'));
    expect((await llm(request)).complete).toBe(false);
  });

  test('失败的调用也记一行，然后照样抛出', async () => {
    const { llm, calls } = connected(402, { error: { message: 'Insufficient Balance' } });
    await expect(llm(request)).rejects.toThrow('Insufficient Balance');
    expect(calls).toMatchObject([{ purpose: 'draft', fingerprint: null, usage: null, error: '402 APIError' }]);
  });

  test('连不上的，记录里看得出是连不上', async () => {
    const calls: LlmCall[] = [];
    const llm = deepseek(async (call) => void calls.push(call), { maxRetries: 0, fetch: async () => { throw new TypeError('fetch failed'); } });
    await expect(llm(request)).rejects.toThrow();
    expect(calls).toMatchObject([{ usage: null, error: 'APIConnectionError' }]);
  });

  test('状态码是 200 却没有回答或用量的，也算失败', async () => {
    for (const broken of [{ ...reply('{}'), choices: [] }, { ...reply('{}'), usage: null }]) {
      const { llm, calls } = connected(200, broken);
      await expect(llm(request)).rejects.toThrow('没有用量或者回答');
      expect(calls).toMatchObject([{ usage: null, error: expect.stringContaining('没有用量或者回答') }]);
    }
  });
});

test('费用：峰时翻倍，周末全天是谷时，不认识的模型不猜', () => {
  const usage = { cacheHitTokens: 1_000_000, cacheMissTokens: 1_000_000, outputTokens: 1_000_000, reasoningTokens: 0 };
  expect(costOf('deepseek-flash', usage, OFF_PEAK)).toBeCloseTo(0.753, 9);
  expect(costOf('deepseek-flash', usage, PEAK)).toBeCloseTo(1.506, 9);
  expect(costOf('deepseek-flash', usage, new Date('2027-01-02T02:00:00Z'))).toBeCloseTo(0.753, 9);
  expect(costOf('deepseek-v4-pro', usage, OFF_PEAK)).toBeCloseTo(2.662, 9);
  expect(costOf('别的模型', usage, OFF_PEAK)).toBe(null);
  expect([showCost(sumCost([0.1, 0.25])), showCost(sumCost([0.1, null])), showCost(sumCost([]))]).toEqual(['0.3500 美元', '不知道单价', '0.0000 美元']);
});
