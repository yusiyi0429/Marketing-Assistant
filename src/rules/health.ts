// 规则体检：在圈客结果里找可疑的口径。只报告，不拦截。约定见实施计划第 9.5 节。
import type { Client } from 'pg';
import type { ManifestCampaign } from './generate.ts';

export type Finding = {
  /** 圈不到人；圈了全部客户；两个活动圈的人完全相同；同一个互斥组的两个活动圈到同样的人。 */
  kind: 'nobody' | 'everybody' | 'identical' | 'overlap';
  campaigns: string[];
  customers: number;
};
export const FINDING_TEXT: Record<Finding['kind'], string> = {
  nobody: '圈不到人', everybody: '圈了全部客户', identical: '圈的人完全相同', overlap: '在同一个互斥组，人群有重叠',
};

type Member = Pick<ManifestCampaign, 'campaign' | 'exclusiveGroup'>;
/** 两个活动共有的客户数。没有共有的不用列。 */
export type Pair = { a: string; b: string; shared: number };

/** counts 是各活动的人数，total 是全部客户数。 */
export function diagnose(counts: Record<string, number>, total: number, pairs: Pair[], campaigns: Member[]): Finding[] {
  const groupOf = (name: string) => campaigns.find((c) => c.campaign === name)!.exclusiveGroup;
  const findings: Finding[] = [];
  for (const [campaign, customers] of Object.entries(counts).sort()) {
    if (customers === 0) findings.push({ kind: 'nobody', campaigns: [campaign], customers });
    if (customers === total) findings.push({ kind: 'everybody', campaigns: [campaign], customers });
  }
  for (const { a, b, shared } of pairs) {
    if (shared === counts[a] && shared === counts[b]) findings.push({ kind: 'identical', campaigns: [a, b], customers: shared });
    if (groupOf(a) !== null && groupOf(a) === groupOf(b)) findings.push({ kind: 'overlap', campaigns: [a, b], customers: shared });
  }
  return findings;
}

/** 体检一次批量的结果。 */
export async function checkHealth(client: Client, runId: number, campaigns: Member[]): Promise<Finding[]> {
  const { counts, total } = (await client.query<{ counts: Record<string, number>; total: number }>(
    'SELECT counts, (SELECT count(*)::int FROM customer) AS total FROM app.batch_run WHERE run_id = $1', [runId],
  )).rows[0]!;
  // 先按客户归拢再配对，不用自连接：刚写完的表还没有统计信息，自连接会选到很慢的执行计划
  const { rows: pairs } = await client.query<Pair>(
    `WITH customers AS (SELECT array_agg(campaign ORDER BY campaign) AS campaigns FROM app.match WHERE run_id = $1 GROUP BY customer_id)
     SELECT a.campaign AS a, b.campaign AS b, count(*)::int AS shared
     FROM customers, unnest(campaigns) WITH ORDINALITY AS a (campaign, i), unnest(campaigns) WITH ORDINALITY AS b (campaign, i)
     WHERE a.i < b.i GROUP BY 1, 2 ORDER BY 1, 2`,
    [runId],
  );
  return diagnose(counts, total, pairs, campaigns);
}
