// 批量圈客：每个在生效期内的活动圈出全部能联系的客户，写进 app.match。约定见实施计划第 9.2 节。
import type { Client } from 'pg';
import { DATA_NS } from '../config.ts';
import { relationIn } from '../rules/generate.ts';
import { streamKeys } from '../sparql.ts';
import { devStack } from './processes.ts';
import { activeRun } from './release.ts';

export type BatchRun = {
  runId: number;
  releaseId: number;
  asOf: string;
  /** 各活动的人数，在生效期内的都有，圈不到人的是 0。 */
  counts: Record<string, number>;
  /** 写进 app.match 的内容的校验和，与行的先后和运行号无关。 */
  checksum: string;
  /** 同一个发布和基准日上次跑出来的，第一次跑是 null。回滚之后重跑，两个校验和应当相同，除非中间有动作改过业务数据。 */
  previous: { checksum: string; actionsSince: number } | null;
};

/** 同一个发布和基准日重跑时，整个替换掉上次的结果。中途失败时上次的结果还在。 */
export async function runBatch(client: Client, stack = devStack): Promise<BatchRun> {
  await client.query('BEGIN');
  try {
    const { releaseId, asOf, endpoint, campaigns } = await activeRun(client, stack);
    const started = (await client.query<{ now: Date }>('SELECT clock_timestamp() AS now')).rows[0]!.now;
    // old 是上次的那一行，第一次跑是空的。动作从上次开始跑的时候数起：跑到一半提交的，那次不一定看到了
    const { rows } = await client.query<{ run_id: number; before: string | null; actions: number }>(
      `INSERT INTO app.batch_run (release_id, as_of, started_at, finished_at, counts, checksum) VALUES ($1, $2, $3, $3, '{}', '')
       ON CONFLICT (release_id, as_of) DO UPDATE SET started_at = excluded.started_at
       RETURNING run_id, old.checksum AS before, (SELECT count(*)::int FROM app.action_log WHERE created_at > old.started_at) AS actions`,
      [releaseId, asOf, started],
    );
    const { run_id: runId, before, actions: actionsSince } = rows[0]!;
    await client.query('DELETE FROM app.match WHERE run_id = $1', [runId]);

    const relation = relationIn(campaigns, 'contactableFor');
    const counts: Record<string, number> = {};
    for (const c of campaigns.filter((k) => k.inEffect)) {
      counts[c.campaign] = 0;
      for await (const customers of streamKeys(endpoint, `SELECT DISTINCT ?c WHERE { ?c :${relation} :${c.campaign} }`, `${DATA_NS}customer/`)) {
        await client.query(
          `INSERT INTO app.match (run_id, campaign, customer_id, rule_id, rule_version)
           SELECT $1, $2, customer_id, $4, $5 FROM unnest($3::bigint[]) AS customer_id`,
          [runId, c.campaign, customers, c.rule, c.version],
        );
        counts[c.campaign]! += customers.length;
      }
    }

    const { checksum } = (await client.query<{ checksum: string }>(
      `SELECT coalesce(sum(hashtextextended(concat_ws(' ', campaign, customer_id, rule_id, rule_version), 0)), 0)::text AS checksum
       FROM app.match WHERE run_id = $1`,
      [runId],
    )).rows[0]!;
    await client.query('UPDATE app.batch_run SET finished_at = clock_timestamp(), counts = $2, checksum = $3 WHERE run_id = $1', [runId, counts, checksum]);
    await client.query('COMMIT');
    return { runId, releaseId, asOf, counts, checksum, previous: before === null ? null : { checksum: before, actionsSince } };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  }
}
