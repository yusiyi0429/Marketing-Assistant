// 起草回归和对话回归共用的真模型：记下每次调用，跑之前先估要花多少钱。
import type { Client, Pool } from 'pg';
import { recordCall } from '../src/llm/calls.ts';
import { deepseek, type Llm, type LlmCall } from '../src/llm/client.ts';
import { costOf } from '../src/llm/price.ts';

/** 用途和模型名由评测定，不看被测的代码写的是什么。每次调用照样记在 app.llm_call，也留在 calls 里，好算这一次的费用。 */
export function evalModel(db: Pool, purpose: string, model: string): { llm: Llm; calls: LlmCall[] } {
  const calls: LlmCall[] = [];
  const record = recordCall(db);
  const call = deepseek(async (c) => { calls.push(c); await record(c); });
  return { calls, llm: (request, signal) => call({ ...request, purpose, model }, signal) };
}

/** 接口返回的服务端配置标识。模型名没有变、底层换过的，看它。 */
export const fingerprintsOf = (calls: LlmCall[]): string[] => [...new Set(calls.flatMap((c) => c.fingerprint ?? []))];

/**
 * 预计费用：照以前同样用途的调用，一次平均多少 token，按 at 时的价格算。
 * 优先用这个模型自己的记录，没有就用别的模型的。从来没有调过，或者不知道单价的，返回 null。
 */
export async function expectedCost(client: Client, purposes: string[], model: string, calls: number, at = new Date()): Promise<number | null> {
  const { rows } = await client.query<{ hit: number; miss: number; output: number }>(
    `SELECT avg(cache_hit_tokens)::float8 AS hit, avg(cache_miss_tokens)::float8 AS miss, avg(output_tokens)::float8 AS output
     FROM app.llm_call WHERE purpose = ANY ($1) AND error IS NULL GROUP BY model ORDER BY model = $2 DESC, count(*) DESC LIMIT 1`, [purposes, model],
  );
  if (!rows[0]) return null;
  const { hit, miss, output } = rows[0];
  const once = costOf(model, { cacheHitTokens: hit, cacheMissTokens: miss, outputTokens: output, reasoningTokens: 0 }, at);
  return once === null ? null : once * calls;
}
