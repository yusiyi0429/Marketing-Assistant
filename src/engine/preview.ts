// 影响预览：草稿还没有发布，先拿它的独立查询在正在运行的 Ontop 上跑一遍，看圈到谁。见实施计划第 11 节第 4 步。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client } from 'pg';
import type { ManifestCampaign } from '../rules/generate.ts';
import { diagnose, type Finding, type Pair } from '../rules/health.ts';
import { customersFrom } from '../sparql.ts';
import { evidence, type CheckedCondition } from './evaluate.ts';
import { devStack } from './processes.ts';
import { activeRun, type ActiveRun } from './release.ts';

export type Preview = {
  /** 全部客户有多少。 */
  total: number;
  hits: number;
  /** 和正在运行的发布里的同一个活动比，新活动没有可比的。例子是没过的条件：多出来的人看旧口径，少掉的人看新口径。 */
  change: { version: number; before: number; added: number; removed: number; addedExamples: string[]; removedExamples: string[] } | null;
  /** 和别的活动共有的客户，没有共有的不列。 */
  overlaps: { campaign: string; label: string; customers: number; shared: number }[];
  /** 命中的客户里抽 10 位，逐条件的实际值。只有折算后的数，不带客户号。 */
  samples: CheckedCondition[][];
  findings: Finding[];
};

/** 均匀取 n 个，不够就全取。先排好序，同样的人群每次取到的相同。 */
const spread = (ids: Set<string>, n: number): string[] => {
  const sorted = [...ids].sort((a, b) => Number(a) - Number(b));
  const length = Math.min(n, sorted.length);
  return Array.from({ length }, (_, i) => sorted[Math.floor((i * sorted.length) / length)]!);
};

/** 草稿的查询模板在 directory 里。startedFrom 是起草时依据的发布和基准日。 */
export async function previewDraft(
  client: Client, draft: ManifestCampaign, directory: string, startedFrom: { releaseId: number; asOf: string }, stack = devStack,
): Promise<Preview> {
  await client.query('BEGIN'); // 事务结束之前都不会切换发布
  try {
    const run = await activeRun(client, stack);
    if (run.releaseId !== startedFrom.releaseId || run.asOf !== startedFrom.asOf) throw new Error('起草期间切换了发布或基准日，要重新起草');
    const everyone = new Set((await client.query<{ id: string }>('SELECT customer_id::text AS id FROM customer')).rows.map((r) => r.id));

    // 基准日在不在生效期内，不影响看这条口径圈到谁
    const drafted: ActiveRun = { ...run, directory, campaigns: [{ ...draft, inEffect: true }] };
    const customersOf = async (r: ActiveRun, campaign: string) =>
      new Set(await customersFrom(r.endpoint, readFileSync(join(r.directory, `${campaign}.match.rq`), 'utf8')));
    /** 几位客户各有哪些条件没过，实际值是多少。 */
    const failures = (r: ActiveRun, ids: string[]) => Promise.all(ids.map(async (id) =>
      (await evidence(r, id, draft.campaign)).conditions.filter((c) => c.status !== 'met').map((c) => `${c.text}（实际：${c.shown ?? '缺数据'}）`).join('；')));

    const hits = await customersOf(drafted, draft.campaign);
    const released = run.campaigns.find((c) => c.campaign === draft.campaign);
    let change: Preview['change'] = null;
    if (released) {
      const before = await customersOf(run, released.campaign);
      const [added, removed] = [hits.difference(before), before.difference(hits)];
      change = {
        version: released.version, before: before.size, added: added.size, removed: removed.size,
        addedExamples: await failures(run, spread(added, 3)), removedExamples: await failures(drafted, spread(removed, 3)),
      };
    }

    const overlaps: Preview['overlaps'] = [];
    for (const { campaign, label } of run.campaigns.filter((c) => c !== released && c.inEffect)) {
      const customers = await customersOf(run, campaign);
      const shared = hits.intersection(customers).size;
      if (shared > 0) overlaps.push({ campaign, label, customers: customers.size, shared });
    }
    overlaps.sort((a, b) => b.shared - a.shared);

    // 圈人和取证据是两条查询，互相核对：圈到的都该满足，没圈到的都该有一条不满足
    const [samples, others] = await Promise.all([hits, everyone.difference(hits)].map((ids) => Promise.all(spread(ids, 10).map((id) => evidence(drafted, id, draft.campaign)))));
    if (samples!.some((s) => !s.contactable) || others!.some((s) => s.contactable)) throw new Error(`${draft.campaign} 的独立查询和证据查询对不上，预览的人数不可信`);

    const counts = Object.fromEntries([[draft.campaign, hits.size], ...overlaps.map((o) => [o.campaign, o.customers])]) as Record<string, number>;
    const pairs = overlaps.map((o): Pair => ({ a: draft.campaign, b: o.campaign, shared: o.shared }));
    const findings = diagnose(counts, everyone.size, pairs, [draft, ...run.campaigns]).filter((f) => f.campaigns.includes(draft.campaign));
    return { total: everyone.size, hits: hits.size, change, overlaps, samples: samples!.map((s) => s.conditions), findings };
  } finally {
    await client.query('COMMIT');
  }
}
