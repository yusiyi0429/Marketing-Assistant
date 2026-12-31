// 模型调用的记录和汇总，都在 app.llm_call。
import type { Client, Pool } from 'pg';
import type { LlmCall } from './client.ts';

export const recordCall = (db: Pool | Client) => async ({ purpose, model, fingerprint, startedAt, ms, usage, error }: LlmCall): Promise<void> => {
  await db.query(
    `INSERT INTO app.llm_call (purpose, model, fingerprint, started_at, duration_ms, cache_hit_tokens, cache_miss_tokens, output_tokens, reasoning_tokens, cost_usd, error)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [purpose, model, fingerprint, startedAt, ms, usage?.cacheHitTokens, usage?.cacheMissTokens, usage?.outputTokens, usage?.reasoningTokens, usage?.costUsd, error],
  );
};

/** 今天一共花了多少美元，从东八区的零点算起。 */
export async function spentToday(db: Pool | Client): Promise<number> {
  const { rows } = await db.query<{ usd: number }>(
    "SELECT coalesce(sum(cost_usd), 0)::float8 AS usd FROM app.llm_call WHERE started_at >= date_trunc('day', now(), 'Asia/Taipei')",
  );
  return rows[0]!.usd;
}

export type CallSummary = {
  purpose: string; model: string; calls: number; failed: number;
  cacheHitTokens: number; cacheMissTokens: number; outputTokens: number; reasoningTokens: number;
  /** 有一次成功的调用不知道单价，就是 null。 */
  costUsd: number | null;
  medianMs: number; p95Ms: number;
};

/** 按用途和模型汇总。 */
export async function summarizeCalls(client: Client): Promise<CallSummary[]> {
  const { rows } = await client.query<CallSummary>(
    `SELECT purpose, model, count(*)::int AS calls, count(error)::int AS failed,
       coalesce(sum(cache_hit_tokens), 0)::float8 AS "cacheHitTokens", coalesce(sum(cache_miss_tokens), 0)::float8 AS "cacheMissTokens",
       coalesce(sum(output_tokens), 0)::float8 AS "outputTokens", coalesce(sum(reasoning_tokens), 0)::float8 AS "reasoningTokens",
       CASE WHEN bool_or(error IS NULL AND cost_usd IS NULL) THEN NULL ELSE coalesce(sum(cost_usd), 0)::float8 END AS "costUsd",
       percentile_disc(0.5) WITHIN GROUP (ORDER BY duration_ms) AS "medianMs", percentile_disc(0.95) WITHIN GROUP (ORDER BY duration_ms) AS "p95Ms"
     FROM app.llm_call GROUP BY 1, 2 ORDER BY 1, 2`,
  );
  return rows;
}
