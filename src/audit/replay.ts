// 重放推荐：把客户的数据倒回当时，用它自己的发布号和基准日再算一遍，逐项和记录比。约定见实施计划第 14 节。
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Client } from 'pg';
import { BUILD_DIR } from '../config.ts';
import { stackOn } from '../engine/processes.ts';
import type { RankContext } from '../engine/rank.ts';
import { temporaryRun } from '../engine/release.ts';
import { inParallel } from '../parallel.ts';
import { emptyDatabase } from '../synth/temporary.ts';
import { cardOf, type Card } from '../tools/tools.ts';
import { copyPast, type Moment } from './past.ts';

/** 另起的进程用这几个端口，不碰正在运行的。 */
const spareStack = stackOn('-replay', { fuseki: 0, ontop: 38086, checker: 33036, trial: 0 }, join(BUILD_DIR, 'replay'));

type Recorded = Card & Moment & {
  session: string;
  release: number;
  asOf: string;
  at: Date;
  /** 当时的名额、约定和谈话。M8 第 3 步以前的没有记，是空的，照以前的办法重放。 */
  context: RankContext | null;
  /** 业务数据是什么时候生成的。 */
  generatedAt: Date;
  /** 推荐在前，数据在后。 */
  outdated: boolean;
};
/** 哪一项对不上。没有这一项的一边是 undefined。 */
export type Difference = { where: string; recorded: unknown; replayed: unknown };
export type Replay = Recorded & (
  | { status: 'same' | 'different'; replayed: Card; differences: Difference[] }
  | { status: 'impossible'; reason: string }
);

const FIELDS: Record<string, string> = {
  items: '推荐', suppressed: '适合但没有推', rank: '名次', label: '名称', benefit: '权益', disclosure: '必须披露语',
  layer: '层', text: '条件', source: '出处', status: '判定', shown: '实际值', reason: '原因', by: '挡住它的活动', waived: '放过',
};

/** 活动和条件按名字对，不按位置：少了一个活动，只报这一个。先后由名次比。 */
const byName = ({ items, suppressed }: Card) => ({
  items: Object.fromEntries(items.map(({ campaign, conditions, ...rest }) =>
    [campaign, { ...rest, ...Object.fromEntries(conditions.map(({ id, ...c }) => [id, c])) }])),
  suppressed: Object.fromEntries(suppressed.map(({ campaign, ...rest }) => [campaign, rest])),
});

/** 一层层往下找，不挑字段：以后卡片上多了一项，不用改这里也会比到。 */
function compare(recorded: unknown, replayed: unknown, path: string[] = []): Difference[] {
  if (isDeepStrictEqual(recorded, replayed)) return [];
  const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
  if (!isObject(recorded) || !isObject(replayed)) return [{ where: path.join(' '), recorded, replayed }];
  return [...new Set([...Object.keys(recorded), ...Object.keys(replayed)])]
    .flatMap((key) => compare(recorded[key], replayed[key], [...path, FIELDS[key] ?? key]));
}
export const differencesOf = (recorded: Card, replayed: Card): Difference[] => compare(byName(recorded), byName(replayed));

/** 当时最多推几个没有存。有因为名额没推的，就是推了几个；没有的，名额多大结果都一样。 */
const topNOf = ({ items, suppressed }: Card) => (suppressed.some((s) => s.reason === 'top_n') ? items.length : Infinity);

async function load(client: Client, ids: number[] | null): Promise<Recorded[]> {
  const { rows } = await client.query<Recorded>(
    `SELECT recommendation_id AS id, session_id AS session, customer_id AS customer, release_id AS release, r.as_of AS "asOf", items, suppressed, context,
       created_at AS at, generated_at AS "generatedAt", created_at < generated_at AS outdated,
       coalesce((SELECT jsonb_agg(edit ORDER BY action_id) FROM app.action_log l JOIN app.session s USING (session_id), jsonb_array_elements(edits) edit
                 WHERE s.customer_id = r.customer_id AND l.created_at > r.created_at), '[]') AS later
     FROM app.recommendation r CROSS JOIN app.dataset_info WHERE $1::int[] IS NULL OR recommendation_id = ANY ($1) ORDER BY 1`, [ids],
  );
  const missing = ids?.find((id) => !rows.some((r) => r.id === id));
  if (missing !== undefined) throw new Error(`没有推荐 ${missing}`);
  return rows;
}

/** 同一个发布和基准日的几条推荐，在当时的数据上再算一遍。临时库和 Ontop 用完就删掉、停掉。 */
async function recompute(client: Client, group: Recorded[], spare: typeof spareStack): Promise<Card[]> {
  const { release, asOf } = group[0]!;
  const { db, drop } = await emptyDatabase(`${client.database}_replay`);
  try {
    return await temporaryRun(client, release, asOf, spare,
      (run, semantics) => inParallel(group, (r) => cardOf({ run, semantics }, String(r.id), topNOf(r), r.context)),
      async (semantics) => {
        await copyPast(client, db, group, semantics);
        return db.database;
      });
  } finally {
    await drop();
  }
}

/** 重放几条推荐，ids 写 null 是全部。结果按推荐编号排。临时库和端口只有一份，所以一次只做一个。 */
export async function replay(client: Client, ids: number[] | null, spare = spareStack): Promise<Replay[]> {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'); // 做到一半有动作提交了，也看不见
  try {
    // 看到的是第一条查询开始时的数据，而 LOCK TABLE 不算查询：正在重新生成的，先等它做完再看
    await client.query('LOCK TABLE app.active_run IN ROW SHARE MODE');
    const { rows } = await client.query<{ free: boolean }>("SELECT pg_try_advisory_xact_lock(hashtext('replay')) AS free");
    if (!rows[0]!.free) throw new Error('另一个重放还没有做完，等它做完再来');
    return await replayAll(client, ids, spare);
  } finally {
    await client.query('COMMIT');
  }
}

async function replayAll(client: Client, ids: number[] | null, spare: typeof spareStack): Promise<Replay[]> {
  const records = await load(client, ids);
  const replays: Replay[] = records.filter((r) => r.outdated).map((r) => ({
    ...r, status: 'impossible',
    reason: `业务数据在 ${r.generatedAt.toLocaleString('zh-CN')} 重新生成过，这条推荐是 ${r.at.toLocaleString('zh-CN')} 给的，当时的数据已经没有了`,
  }));
  for (const group of Map.groupBy(records.filter((r) => !r.outdated), (r) => `${r.release} ${r.asOf}`).values()) {
    const cards = await recompute(client, group, spare);
    replays.push(...group.map((r, i): Replay => {
      const differences = differencesOf(r, cards[i]!);
      return { ...r, status: differences.length === 0 ? 'same' : 'different', replayed: cards[i]!, differences };
    }));
  }
  return replays.sort((a, b) => a.id - b.id);
}
