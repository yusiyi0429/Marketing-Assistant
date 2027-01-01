// 新口径限时试跑。有的写法圈得对，却要跑几分钟，批量和发布页都会卡在它上面（实施计划第 17 节第 34 条），所以存发布之前先跑一遍。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client } from 'pg';
import type { JavaService } from '../engine/processes.ts';
import type { Inferred } from '../rules/generate.ts';
import type { Problem } from '../rules/load.ts';
import type { Campaign } from '../semantic/campaigns.ts';
import { customersFrom } from '../sparql.ts';

/** 一个活动最多跑多少毫秒。现有的 20 个在 10 万客户上最慢 0.2 秒（2027-01-01）。 */
export const TIME_LIMIT = 10_000;

/** 生成的查询在 directory 里。relation 是批量问的那个关系。 */
type Trial = { directory: string; relation: Inferred };

/**
 * 在 ontop 上把每个活动各跑一遍，超过 limit 毫秒的停掉，接着跑下一个。一个一个来，免得互相拖慢。
 * 批量照规则圈人，影响预览用独立查询。同一条口径，两边的执行计划不同，会一快一慢，所以都要跑。
 */
export async function slowCampaigns(client: Client, ontop: JavaService, { directory, relation }: Trial, campaigns: Pick<Campaign, 'name' | 'label' | 'definedIn'>[], limit: number): Promise<Problem[]> {
  const problems: Problem[] = [];
  for (const { name, label, definedIn } of campaigns) {
    const ways = [['照规则圈人', `SELECT DISTINCT ?c WHERE { ?c :${relation} :${name} }`], ['独立查询', readFileSync(join(directory, `${name}.match.rq`), 'utf8')]] as const;
    for (const [way, query] of ways) {
      const started = performance.now();
      const timeout = AbortSignal.timeout(limit);
      try {
        await customersFrom(ontop.endpoint, query, timeout);
      } catch (e) {
        if (!timeout.aborted) throw e;
        const seconds = ((performance.now() - started) / 1_000).toFixed(1);
        await cancelQueries(client, ontop);
        problems.push({ file: definedIn, line: null, at: 'when', message: `${label}（${name}）${way}跑了 ${seconds} 秒还没有跑完，最多 ${limit / 1_000} 秒。常见的两种：“没有某款产品”写成 not_exists，改成函数，数出来等于 0；两条“不属于某客群”配平均资产，把两个客群合成一个再排除` });
        break; // 已经存不了，另一条不用再等
      }
    }
  }
  return problems;
}

/** 断开以后 Ontop 不会去停数据库里的那条查询，它会一直跑下去。client 在事务里，pg_stat_activity 只在头一次看时取，要先清掉。 */
async function cancelQueries(client: Client, ontop: JavaService): Promise<void> {
  await client.query('SELECT pg_stat_clear_snapshot()');
  await client.query("SELECT pg_cancel_backend(pid) FROM pg_stat_activity WHERE application_name = $1 AND state = 'active'", [ontop.name]);
}
