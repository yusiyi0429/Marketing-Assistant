// 模型适配层。对外只有 Llm 这一个入口，DeepSeek 特有的字段不出这个目录。约定见实施计划第 13 节。
import OpenAI, { APIError, type ClientOptions } from 'openai';
import type {
  ChatCompletionCreateParamsNonStreaming, ChatCompletionFunctionTool, ChatCompletionMessage, ChatCompletionMessageParam, CompletionUsage,
} from 'openai/resources';
import { LLM_BASE_URL } from '../config.ts';
import { costOf } from './price.ts';

export type LlmRequest = {
  /** 用在哪里，例如 draft。记录和汇总都按它分。 */
  purpose: string;
  model: string;
  messages: ChatCompletionMessageParam[];
  tools?: ChatCompletionFunctionTool[];
  thinking: boolean;
  /** 只输出 JSON。提示词里要有 json 字样和例子；模型写出来的不是合法 JSON 时，接口会把内容换成空格。 */
  json: boolean;
};

export type Usage = {
  /** 输入分命中和没命中前缀缓存两部分，单价差几十倍。 */
  cacheHitTokens: number;
  cacheMissTokens: number;
  /** 含思考。 */
  outputTokens: number;
  reasoningTokens: number;
  /** 不知道单价的模型是 null。 */
  costUsd: number | null;
};

export type LlmReply = {
  /** 原样接到对话后面，就是下一轮的上文。 */
  message: ChatCompletionMessage;
  /** 说完了才停的。到了长度上限，或者服务端资源不足中断的，内容不完整。 */
  complete: boolean;
  usage: Usage;
  ms: number;
};

/** signal 用来限时，到点就中断，算一次失败的调用。 */
export type Llm = (request: LlmRequest, signal?: AbortSignal) => Promise<LlmReply>;

/** 一次调用的记录，失败的没有 usage。 */
export type LlmCall = Pick<LlmRequest, 'purpose' | 'model'> & {
  startedAt: Date;
  ms: number;
  fingerprint: string | null;
  usage: Usage | null;
  error: string | null;
};

/** 输出的上限，思考也算在里面。设小了，JSON 会在中途截断。 */
export const MAX_TOKENS = 65_536;

/** record 在每次调用之后执行一次，不论成败。 */
export function deepseek(record: (call: LlmCall) => Promise<void>, options: Pick<ClientOptions, 'fetch' | 'maxRetries'> = {}): Llm {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) throw new Error('没有 DEEPSEEK_API_KEY。在项目根目录建 .env.local，写一行 DEEPSEEK_API_KEY=<密钥>');
  // 不是一行可见字符的话，SDK 拼请求头时会报错，报错里带着整个密钥
  if (!/^[\x21-\x7e]+$/.test(apiKey)) throw new Error('DEEPSEEK_API_KEY 里有空格、换行或者中文字符，检查 .env.local');
  // SDK 会把几个给 OpenAI 用的环境变量当请求头发出去。组织和项目写成 null 就不读，自定义请求头没有开关，只能删掉。
  delete process.env.OPENAI_CUSTOM_HEADERS;
  // 断连、429、5xx 由 SDK 自己重试两次，算在同一次调用里
  const client = new OpenAI({ baseURL: LLM_BASE_URL, apiKey, organization: null, project: null, ...options });

  return async ({ purpose, model, messages, tools, thinking, json }, signal) => {
    const request: ChatCompletionCreateParamsNonStreaming & { thinking: { type: 'enabled' | 'disabled' } } = {
      model, messages, max_tokens: MAX_TOKENS,
      thinking: { type: thinking ? 'enabled' : 'disabled' },
      ...(tools && { tools }),
      ...(json && { response_format: { type: 'json_object' } }),
    };
    const startedAt = new Date();
    const started = performance.now();
    const call = () => ({ purpose, model, startedAt, ms: Math.round(performance.now() - started) });
    let completion;
    try {
      completion = await client.chat.completions.create(request, { signal });
      if (!completion.usage || !completion.choices?.[0]) throw new Error('返回里没有用量或者回答');
    } catch (e) {
      // 连不上和超时没有状态码，要从类名看出来
      await record({ ...call(), fingerprint: null, usage: null, error: e instanceof APIError ? `${e.status ?? ''} ${e.constructor.name}`.trim() : String(e) });
      throw e;
    }
    const tokens = completion.usage as CompletionUsage & { prompt_cache_hit_tokens: number; prompt_cache_miss_tokens: number };
    const counts = {
      cacheHitTokens: tokens.prompt_cache_hit_tokens, cacheMissTokens: tokens.prompt_cache_miss_tokens,
      outputTokens: tokens.completion_tokens, reasoningTokens: tokens.completion_tokens_details?.reasoning_tokens ?? 0,
    };
    const usage = { ...counts, costUsd: costOf(model, counts, startedAt) };
    const finished = call();
    await record({ ...finished, fingerprint: completion.system_fingerprint ?? null, usage, error: null });
    const { message, finish_reason: reason } = completion.choices[0]!;
    return { message, complete: reason === 'stop' || reason === 'tool_calls', usage, ms: finished.ms };
  };
}
