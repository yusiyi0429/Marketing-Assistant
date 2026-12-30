// 采纳率：客户经理的反馈按活动和规则汇总，见实施计划第 14 节。只作为调整优先级的参考，不影响适不适合。
import type { Client } from 'pg';
import type { Outcome } from '../api.ts';

export type Adoption = { campaign: string; rule: string; version: number } & Record<Outcome, number> & {
  /** 采纳 ÷（采纳 + 婉拒 + 约时间）。没有提到的，客户没有听到，不算在内。一通都没提到的是 null。 */
  rate: number | null;
};
export type AdoptionReport = {
  rows: Adoption[];
  /** 一共记了几条，来自几次谈话，最早和最晚是什么时候。 */
  recorded: number;
  calls: number;
  from: Date | null;
  to: Date | null;
};

/** 同一次谈话里，一个活动只算 feedback_id 最大的那一条：客户经理改主意就再记一条。黄金客户的答复是造出来的，没有会话，不算。 */
export async function adoption(client: Client): Promise<AdoptionReport> {
  const { rows } = await client.query<Omit<Adoption, 'rate'>>(
    `WITH final AS (
       SELECT DISTINCT ON (session_id, campaign) campaign, rule_id, rule_version, outcome
       FROM feedback WHERE session_id IN (SELECT session_id FROM app.session)
       ORDER BY session_id, campaign, feedback_id DESC)
     SELECT campaign, rule_id AS rule, rule_version AS version,
       count(*) FILTER (WHERE outcome = 'accepted')::int AS accepted, count(*) FILTER (WHERE outcome = 'declined')::int AS declined,
       count(*) FILTER (WHERE outcome = 'callback')::int AS callback, count(*) FILTER (WHERE outcome = 'not_mentioned')::int AS not_mentioned
     FROM final GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`,
  );
  const all = await client.query<Omit<AdoptionReport, 'rows'>>(
    'SELECT count(*)::int AS recorded, count(DISTINCT session_id)::int AS calls, min(created_at) AS "from", max(created_at) AS "to" FROM feedback WHERE session_id IN (SELECT session_id FROM app.session)',
  );
  return {
    ...all.rows[0]!,
    rows: rows.map((r) => {
      const heard = r.accepted + r.declined + r.callback;
      return { ...r, rate: heard === 0 ? null : r.accepted / heard };
    }),
  };
}
