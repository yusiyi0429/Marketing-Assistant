// 重放推荐：用它自己的发布号和基准日再算一遍，逐项和记录比。约定见实施计划第 14 节。
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Client } from 'pg';
import { BUILD_DIR } from '../config.ts';
import { withRun } from '../engine/evaluate.ts';
import { devStack, stackOn } from '../engine/processes.ts';
import { temporaryRun, type ActiveRun } from '../engine/release.ts';
import { inParallel } from '../parallel.ts';
import { loadSemantics, type Semantics } from '../semantic/semantics.ts';
import { cardOf, type Card } from '../tools/tools.ts';

/** 重放别的发布或基准日时，另起的进程用这几个端口。 */
const spareStack = stackOn('-replay', { fuseki: 0, ontop: 38086, checker: 33036 }, join(BUILD_DIR, 'replay'));

type Recorded = Card & {
  id: number;
  session: string;
  customer: string;
  release: number;
  asOf: string;
  at: Date;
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
  layer: '层', text: '条件', source: '出处', status: '判定', shown: '实际值', reason: '原因', by: '挡住它的活动',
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
    `SELECT recommendation_id AS id, session_id AS session, customer_id AS customer, release_id AS release, r.as_of AS "asOf", items, suppressed,
       created_at AS at, generated_at AS "generatedAt", created_at < generated_at AS outdated
     FROM app.recommendation r CROSS JOIN app.dataset_info WHERE $1::int[] IS NULL OR recommendation_id = ANY ($1) ORDER BY 1`, [ids],
  );
  const missing = ids?.find((id) => !rows.some((r) => r.id === id));
  if (missing !== undefined) throw new Error(`没有推荐 ${missing}`);
  return rows;
}

/** 正在运行的就是这个发布和基准日，直接用它；不是的，另起一个，做完就停。 */
async function onRelease<T>(
  client: Client, { release, asOf }: Recorded, work: (run: ActiveRun, semantics: Semantics) => Promise<T>, running: typeof devStack, spare: typeof devStack,
): Promise<T> {
  const done = await withRun(client, running, async (run) => (run.releaseId === release && run.asOf === asOf
    ? { result: await work(run, await loadSemantics(running.fuseki.endpoint)) } : null));
  return done ? done.result : temporaryRun(client, release, asOf, spare, work);
}

/** 重放几条推荐，ids 写 null 是全部。结果按推荐编号排。 */
export async function replay(client: Client, ids: number[] | null, running = devStack, spare = spareStack): Promise<Replay[]> {
  const records = await load(client, ids);
  const replays: Replay[] = records.filter((r) => r.outdated).map((r) => ({
    ...r, status: 'impossible',
    reason: `业务数据在 ${r.generatedAt.toLocaleString('zh-CN')} 重新生成过，这条推荐是 ${r.at.toLocaleString('zh-CN')} 给的，当时的数据已经没有了`,
  }));
  for (const group of Map.groupBy(records.filter((r) => !r.outdated), (r) => `${r.release} ${r.asOf}`).values()) {
    const cards = await onRelease(client, group[0]!, (run, semantics) =>
      inParallel(group, (r) => cardOf({ run, semantics }, r.customer, topNOf(r))), running, spare);
    replays.push(...group.map((r, i): Replay => {
      const differences = differencesOf(r, cards[i]!);
      return { ...r, status: differences.length === 0 ? 'same' : 'different', replayed: cards[i]!, differences };
    }));
  }
  return replays.sort((a, b) => a.id - b.id);
}
