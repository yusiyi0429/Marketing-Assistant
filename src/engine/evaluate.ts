// 在线评估：一位客户现在适合哪些活动，能为哪些活动联系，每个条件的实际值是多少。约定见实施计划第 8.4、9.3 节。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client, Pool } from 'pg';
import { DATA_NS } from '../config.ts';
import { relationIn, type Inferred, type ManifestCondition } from '../rules/generate.ts';
import { CUSTOMER_ID } from '../rules/render.ts';
import { loadSemantics, type Semantics } from '../semantic/semantics.ts';
import { select, shorten } from '../sparql.ts';
import { judge, show, type Status } from './evidence.ts';
import { devStack, type Stack } from './processes.ts';
import { isInquiry, rank, type RankContext, type Suppressed } from './rank.ts';
import { activeRun, type ActiveRun } from './release.ts';

export type CheckedCondition = Omit<ManifestCondition, 'judgement' | 'quote'> & {
  status: Status;
  /** 展示值，例如“57 周岁”。缺数据时为空。 */
  shown: string | null;
  /** 没有满足，但是客户自己约的，这次放过。 */
  waived?: true;
};
export type Explanation = {
  campaign: string;
  label: string;
  /** 适合：除了能联系那一层，都满足。 */
  suitable: boolean;
  /** 能联系：两层都满足，放过的不算。 */
  contactable: boolean;
  conditions: CheckedCondition[];
};
export type Recommendation = {
  asOf: string;
  release: number;
  items: ({ rank: number } & Explanation)[];
  suppressed: Suppressed[];
};

/** 默认推荐几个。 */
export const TOP_N = 3;

/** 客户号直接拼进查询，所以只接受数字。 */
export function assertCustomerId(customerId: string): string {
  if (!/^\d+$/.test(customerId)) throw new Error(`客户号只能是数字：${customerId}`);
  return customerId;
}

/** 这位客户适合的，或者能联系的全部活动，没有排序。客户不存在时是空的，存不存在要另查。 */
export async function campaignsFor(run: ActiveRun, customerId: string, relation: Inferred): Promise<string[]> {
  const rows = await select(run.endpoint, `SELECT ?k WHERE { <${DATA_NS}customer/${assertCustomerId(customerId)}> :${relationIn(run.campaigns, relation)} ?k }`);
  return rows.map((r) => shorten(r.k!));
}

/** 一位客户在一个活动上逐条件的实际值和判定。waives 是客户自己约的，日子到了：写着可以放过的条件不拦。 */
export async function evidence(run: ActiveRun, customerId: string, campaign: string, waives = false): Promise<Explanation> {
  const c = run.campaigns.find((k) => k.campaign === campaign);
  if (!c) throw new Error(`发布 ${run.releaseId} 里没有活动 ${campaign}`);
  const template = readFileSync(join(run.directory, `${campaign}.evidence.rq`), 'utf8');
  const [row, ...more] = await select(run.endpoint, template.replaceAll(CUSTOMER_ID, assertCustomerId(customerId)));
  if (!row || more.length > 0) throw new Error(`${campaign} 的证据查询应当恰好返回一行`);
  const conditions = c.conditions.map(({ id, layer, text, source, judgement, waivedBy }): CheckedCondition => {
    const status = judge(judgement, row);
    return { id, layer, text, source, status, shown: show(judgement, row, run.asOf), ...(waives && waivedBy && status !== 'met' && { waived: true }) };
  });
  // 不在生效期的活动没有规则，条件都满足也不算适合，要说得出原因
  if (!c.inEffect) {
    conditions.unshift({
      id: `${c.rule}.effective`, layer: 'eligibility', text: `口径在 ${c.effective.from} 至 ${c.effective.to} 生效`,
      source: `${c.rule} 第 ${c.version} 版`, status: 'not_met', shown: `基准日 ${run.asOf}`,
    });
  }
  const failed = conditions.filter((k) => k.status !== 'met' && !k.waived);
  return { campaign, label: c.label, suitable: failed.every((k) => k.layer === 'contact'), contactable: failed.length === 0, conditions };
}

/** 只谈约好的活动时，它的电话次数满了也放过。 */
export const isWaived = (context: RankContext | null, campaign: string): boolean => context !== null && !isInquiry(context) && context.appointment_only && context.campaign === campaign;

/** 规则判定能联系的，加上放过的，排序后取前 N 个，其余的说明为什么不推。客户来问的看适合的，不看能不能联系。 */
export async function ranking(run: ActiveRun, customerId: string, topN: number, context: RankContext | null) {
  const names = await campaignsFor(run, customerId, isInquiry(context) ? 'suitableFor' : 'contactableFor');
  return rank(run.campaigns.filter((c) => names.includes(c.campaign) || isWaived(context, c.campaign)), topN, context);
}

/** 该给这位客户推荐什么，各带证据。 */
export async function recommendation(run: ActiveRun, customerId: string, topN: number, context: RankContext | null): Promise<Recommendation> {
  const { chosen, suppressed } = await ranking(run, customerId, topN, context);
  const items = await Promise.all(chosen.map((c) => evidence(run, customerId, c.campaign, isWaived(context, c.campaign))));
  const contradicted = items.find((i) => !(isInquiry(context) ? i.suitable : i.contactable));
  if (contradicted) throw new Error(`规则判定 ${contradicted.campaign} 能推荐给客户 ${customerId}，证据却不满足`);
  return { asOf: run.asOf, release: run.releaseId, items: items.map((item, i) => ({ rank: i + 1, ...item })), suppressed };
}

/**
 * 在正在运行的发布上做一件事。放在一个事务里，做完之前不会切换发布，前后几次查询出自同一个发布。
 * 切换或重启时有几秒连不上，放开锁等它回来，从头再做，因为发布可能已经换了。
 */
export async function withRun<T>(client: Client, stack: Stack, work: (run: ActiveRun) => Promise<T>): Promise<T> {
  const deadline = performance.now() + 15_000;
  for (;;) {
    await client.query('BEGIN');
    try {
      const result = await work(await activeRun(client, stack));
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK');
      const unreachable = e instanceof TypeError && e.cause !== undefined; // fetch 连不上或中途断开时抛的就是它
      if (!unreachable || performance.now() > deadline) throw e;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

/** 正在运行的发布，和这一次用的连接。 */
export type OnRun = { client: Client; run: ActiveRun };
/** 从连接池取一个连接，在正在运行的发布上做一件事。 */
export async function onRun<T>(pool: Pool, stack: Stack, work: (context: OnRun) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    return await withRun(client, stack, (run) => work({ client, run }));
  } finally {
    client.release();
  }
}

/** 再加上发布的语义层。 */
export type OnRelease = OnRun & { semantics: Semantics };
/** 语义层换了发布才重新读。 */
export function onRelease(pool: Pool, stack: Stack) {
  let known: { releaseId: number; semantics: Semantics } | null = null;
  return <T>(work: (context: OnRelease) => Promise<T> | T): Promise<T> => onRun(pool, stack, async ({ client, run }) => {
    if (known?.releaseId !== run.releaseId) known = { releaseId: run.releaseId, semantics: await loadSemantics(stack.fuseki.endpoint) };
    return work({ client, run, semantics: known.semantics });
  });
}

/** 某个活动为什么适合，或者哪一条没过。 */
export const explain = (client: Client, customerId: string, campaign: string, stack = devStack): Promise<Explanation> =>
  withRun(client, stack, (run) => evidence(run, customerId, campaign));
