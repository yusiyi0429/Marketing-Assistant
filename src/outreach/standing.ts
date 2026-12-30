// 规则管不到、由程序核对的：约好的日子、当天没接通几次、活动还剩几个名额。约定见实施计划第 16 节 M8。
import type { Client, Pool } from 'pg';
import type { Condition } from '../api.ts';
import { assertCustomerId, evidence, recommendation, TOP_N, withRun, type OnRelease, type OnRun, type Recommendation } from '../engine/evaluate.ts';
import { devStack } from '../engine/processes.ts';
import type { InquiryContext, OutreachContext, RankContext } from '../engine/rank.ts';
import type { ActiveRun } from '../engine/release.ts';
import { Rejected } from '../rejected.ts';
import type { Session } from '../session.ts';

/** 当天没接通满几次，当天就不再联系。 */
export const MAX_MISSED = 2;

export type Appointment = { customer: string; date: string; time: string | null; campaign: string | null; reason: string; kind: 'outreach' | 'inquiry' };

/**
 * 还没有办完的约定，每位客户最多一条：只看最后约的那条，那以后在另一次谈话里记过反馈或者咨询，或者登记过接通，就算办完。
 * 客户谢绝营销以后，主动联系时约的不算数，客户来问时约的照常。
 * during 是正在进行的谈话：它自己约的、记的都不算，不然谈到一半，先讲哪个活动会变。
 */
export async function appointments(client: Client | Pool, whose: { customer: string } | { manager: string }, during: string | null = null): Promise<Appointment[]> {
  const [column, value] = 'customer' in whose ? ['customer_id', whose.customer] : ['manager_id', whose.manager];
  const { rows } = await client.query<Appointment>(
    `SELECT customer_id AS customer, appointment_date AS date, to_char(appointment_time, 'HH24:MI') AS time, campaign, reason, kind
     FROM (SELECT DISTINCT ON (customer_id) a.*, marketing_opt_out FROM appointment a JOIN customer USING (customer_id)
           WHERE ${column} = $1 AND a.session_id IS DISTINCT FROM $2 ORDER BY customer_id, appointment_id DESC) a
     WHERE NOT (kind = 'outreach' AND marketing_opt_out)
       AND NOT EXISTS (SELECT FROM (SELECT customer_id, session_id, created_at FROM feedback UNION ALL SELECT customer_id, session_id, created_at FROM inquiry) f
                       WHERE f.customer_id = a.customer_id AND f.created_at > a.created_at
                       AND f.session_id <> a.session_id AND f.session_id IS DISTINCT FROM $2)
       AND NOT EXISTS (SELECT FROM app.action_log l JOIN app.session s USING (session_id) WHERE s.customer_id = a.customer_id AND l.created_at > a.created_at
                       AND l.session_id <> a.session_id AND l.session_id IS DISTINCT FROM $2
                       AND l.edits @? '$[*] ? (@.table == "contact").set.* ? (@.column == "connected" && @.to == true)')`, [value, during]);
  return rows;
}

/** 限名额的活动各还剩几个。全行共用，采纳一位用掉一个。 */
export async function quotaLeft(client: Client, { campaigns }: Pick<ActiveRun, 'campaigns'>): Promise<Map<string, number>> {
  const limited = campaigns.filter((c) => typeof c.quota === 'number');
  const { rows } = await client.query<{ campaign: string; used: number }>(
    `SELECT campaign, count(*)::int AS used FROM last_answer WHERE outcome = 'accepted' AND campaign = ANY ($1) GROUP BY campaign`, [limited.map((c) => c.campaign)]);
  return new Map(limited.map((c) => [c.campaign, Math.max(0, c.quota! - (rows.find((r) => r.campaign === c.campaign)?.used ?? 0))]));
}

export type Check = Pick<Condition, 'text' | 'status' | 'shown'>;
/** left 是活动还剩几个名额，不限的不写。 */
export function checksOf(asOf: string, { appointment, missed, left }: { appointment: Appointment | undefined; missed: number; left?: number | undefined }): Check[] {
  const check = (text: string, shown: string, met: boolean): Check => ({ text, shown, status: met ? 'met' : 'not_met' });
  return [
    check('约好了日子的，日子已经到了', appointment ? `约好 ${appointment.date} 联系` : '没有约过', !appointment || appointment.date <= asOf),
    check(`今天没接通的不到 ${MAX_MISSED} 次`, `没接通 ${missed} 次`, missed < MAX_MISSED),
    check('活动还有名额', left === undefined ? '不限名额' : `还剩 ${left} 个`, left !== 0),
  ];
}

/** 今天打了几次没有接通。 */
export async function missedToday(client: Client, asOf: string, customer: string): Promise<number> {
  const { rows } = await client.query<{ missed: number }>(
    `SELECT count(*)::int AS missed FROM contact WHERE customer_id = $1 AND channel = 'phone' AND contact_date = $2 AND NOT connected`, [customer, asOf]);
  return rows[0]!.missed;
}

const failures = (checks: Pick<Condition, 'text' | 'shown'>[]) => checks.map((c) => `${c.text}（${c.shown ?? '没有数据'}）`).join('；');

/**
 * 打电话之前再核对一遍，不能联系的抛 409，写明原因。campaign 是从哪个活动的名单来的；
 * 不是从名单来的，得有主动联系时约的、日子已经到了的约定。
 */
export async function assertCallable({ client, run }: OnRun, customer: string, campaign: string | null): Promise<void> {
  const [appointment] = await appointments(client, { customer });
  const isDue = appointment !== undefined && appointment.kind === 'outreach' && appointment.date <= run.asOf;
  const about = campaign ?? (isDue ? appointment.campaign : null);
  const left = about === null ? undefined : (await quotaLeft(client, run)).get(about);
  const barred = checksOf(run.asOf, { appointment, missed: await missedToday(client, run.asOf, customer), left }).filter((c) => c.status !== 'met');
  if (barred.length > 0) throw new Rejected(409, `现在不能联系这位客户，没有满足：${failures(barred)}`);
  if (campaign === null && !isDue) throw new Rejected(409, '没有和这位客户约好今天联系，要从活动的名单里联系');
  if (about === null) return;
  if (!run.campaigns.some((c) => c.campaign === about)) throw new Rejected(409, `约好谈的活动 ${about} 已经没有了`);
  const { label, contactable, conditions } = await evidence(run, customer, about, isDue && appointment.campaign === about);
  if (!contactable) throw new Rejected(409, `现在不能为${label}联系这位客户，没有满足：${failures(conditions.filter((c) => c.status !== 'met' && !c.waived))}`);
}

/** 这次谈话里推荐要看的几样。 */
export const contextOf = (context: OnRelease, session: Session): Promise<RankContext | null> =>
  (session.kind === 'inquiry' ? inquiryContext(context, session.customerId) : outreachContext(context, session));

/** 写着同一通不讲哪类活动的，不管写的是哪一类都不给：客户来问时谈的是产品。 */
async function inquiryContext({ client, run, semantics }: OnRelease, customerId: string): Promise<InquiryContext> {
  const { rows } = await client.query<{ optedOut: boolean }>('SELECT marketing_opt_out AS "optedOut" FROM customer WHERE customer_id = $1', [customerId]);
  return {
    kind: 'inquiry', opted_out: rows[0]?.optedOut ?? false, quota_full: await fullOf(client, run),
    off_topic: semantics.campaigns.filter((c) => c.notAlongside.length > 0).map((c) => c.name),
  };
}

/** 名额用完了的活动。 */
const fullOf = async (client: Client, run: ActiveRun): Promise<string[]> => [...await quotaLeft(client, run)].filter(([, n]) => n === 0).map(([name]) => name);

/** 发布是 M8 第 3 步以前生成的，清单里没有名额和不能同一通讲的，返回空的，照以前的办法推荐。 */
async function outreachContext({ client, run }: OnRun, { id, customerId, campaign }: Pick<Session, 'customerId' | 'campaign'> & { id: string | null }): Promise<OutreachContext | null> {
  if (run.campaigns.some((c) => c.apartFrom === undefined)) return null;
  const { rows: answers } = await client.query<{ campaign: string }>(
    `SELECT DISTINCT campaign FROM feedback WHERE customer_id = $1 AND session_id = $2 AND outcome <> 'not_mentioned' ORDER BY campaign`, [customerId, id]);
  const due = (await appointments(client, { customer: customerId }, id)).find((a) => a.date <= run.asOf);
  const about = campaign ?? due?.campaign ?? null;
  const isBooked = due?.kind === 'outreach' && due.campaign === about;
  return {
    campaign: about, quota_full: await fullOf(client, run),
    appointment_only: isBooked && await isCalledOut(run, customerId, about), answered: answers.map((a) => a.campaign),
  };
}

/** 电话次数是不是满了：约好谈的活动，只有可以放过的条件没过。没有写谈哪个活动的，哪一条这样的没过都算满了。 */
async function isCalledOut(run: ActiveRun, customerId: string, about: string | null): Promise<boolean> {
  if (about !== null) {
    const known = run.campaigns.some((c) => c.campaign === about) ? await evidence(run, customerId, about, true) : null;
    return known !== null && known.contactable && known.conditions.some((c) => c.waived);
  }
  // 同一条策略几个活动都有，各看一个就够
  const oneEach = new Map(run.campaigns.flatMap((c) => c.conditions.filter((k) => k.waivedBy).map((k) => [k.id, c.campaign])));
  const found = await Promise.all([...new Set(oneEach.values())].map((name) => evidence(run, customerId, name, true)));
  return found.some((e) => e.conditions.some((c) => c.waived));
}

/** 主动联系时推荐哪前 N 个，不在谈话里，不是从哪个活动的名单来的。命令行用。 */
export const recommend = (client: Client, customerId: string, topN = TOP_N, stack = devStack): Promise<Recommendation> =>
  withRun(client, stack, async (run) => {
    const context = await outreachContext({ client, run }, { id: null, customerId: assertCustomerId(customerId), campaign: null });
    return recommendation(run, customerId, topN, context);
  });
