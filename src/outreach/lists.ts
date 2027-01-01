// 首页、活动的名单、名单里的一位，见实施计划第 16 节 M8。都只读，一次请求在同一个发布上算完。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client, Pool } from 'pg';
import type { CallList, CampaignAtHand, Candidacy, Candidate, Home, Maturing } from '../api.ts';
import { DATA_NS } from '../config.ts';
import { daysBetween, yearsBetween } from '../dates.ts';
import { evidence, onRun, type OnRun } from '../engine/evaluate.ts';
import { devStack } from '../engine/processes.ts';
import { rank } from '../engine/rank.ts';
import { inParallel } from '../parallel.ts';
import { Rejected } from '../rejected.ts';
import { formatNumber } from '../rules/readback.ts';
import { MANAGER_ID } from '../rules/render.ts';
import { assertOperator, ownCustomer } from '../session.ts';
import { select } from '../sparql.ts';
import { appointments, checksOf, MAX_MISSED, quotaLeft, type Appointment } from './standing.ts';

/** 首页上，钱快到期、没有约过的最多列几位。 */
const SOON_SHOWN = 8;

const customerOf = (iri: string) => iri.slice(`${DATA_NS}customer/`.length);

/** 生成好的一条查询，问的是一位客户经理名下的客户。 */
const ask = (run: OnRun['run'], manager: string, file: string) =>
  select(run.endpoint, readFileSync(join(run.directory, file), 'utf8').replaceAll(MANAGER_ID, manager));

/** 名下能联系的客户，各能为哪些活动联系。约好的日子没到的、当天没接通满次数的已经去掉。 */
type Reachable = Map<string, string[]>;
async function reachable({ client, run }: OnRun, manager: string, pending: Appointment[]): Promise<Reachable> {
  const { rows } = await client.query<{ customer: string }>(
    `SELECT customer_id AS customer FROM contact JOIN customer USING (customer_id)
     WHERE manager_id = $1 AND channel = 'phone' AND contact_date = $2 AND NOT connected GROUP BY customer_id HAVING count(*) >= $3`, [manager, run.asOf, MAX_MISSED]);
  const barred = new Set([...rows.map((r) => r.customer), ...pending.filter((a) => a.date > run.asOf).map((a) => a.customer)]);
  // 不问规则推出的 contactableFor：那样每次都要把全部客户算一遍，见实施计划第 8.5 节
  const found = await inParallel(run.campaigns.filter((c) => c.inEffect), async ({ campaign }) =>
    (await ask(run, manager, `${campaign}.list.rq`)).map((r) => ({ customer: customerOf(r.c!), campaign })), 4);
  const byCustomer = Map.groupBy(found.flat(), (r) => r.customer);
  return new Map([...byCustomer].filter(([customer]) => !barred.has(customer)).map(([customer, all]) => [customer, all.map((r) => r.campaign)]));
}

function atHand({ asOf, campaigns }: OnRun['run'], name: string, left: Map<string, number>): CampaignAtHand {
  const { campaign, label, effective } = campaigns.find((c) => c.campaign === name)!;
  return { campaign, label, valid_to: effective.to, days_left: daysBetween(asOf, effective.to), quota_left: left.get(name) ?? null };
}

/** 排法是一个函数的，名下的客户各算一遍。 */
async function measures({ run }: OnRun, manager: string, name: string): Promise<Map<string, number>> {
  if (!run.campaigns.find((c) => c.campaign === name)!.order) return new Map();
  return new Map((await ask(run, manager, `${name}.order.rq`)).map((r) => [customerOf(r.c!), Number(r.value)]));
}

type Details = { age: number; /** 活期合计，和 functions/demand_deposit_total.yaml 同一个口径。 */ demand: number; maturing: Maturing | null; connected: number; missed: number };
/** 有到期日的只有存款和理财。 */
async function detailsOf(client: Client, asOf: string, customers: string[]): Promise<Map<string, Details>> {
  const { rows } = await client.query<Omit<Details, 'age' | 'maturing'> & { customer: string; born: string; name: string | null; amount: number; matures: string }>(
    `SELECT c.id::text AS customer, birth_date AS born, h.*, t.*,
       (SELECT coalesce(sum(amount), 0)::float8 FROM holding JOIN product USING (product_id) WHERE customer_id = c.id AND product_class = 'DemandDeposit') AS demand
     FROM unnest($1::bigint[]) c (id) JOIN customer ON customer_id = c.id
     LEFT JOIN LATERAL (SELECT product_name AS name, amount::float8, maturity_date AS matures FROM holding JOIN product USING (product_id)
                        WHERE customer_id = c.id AND maturity_date BETWEEN $2::date AND $2::date + 30 ORDER BY maturity_date, amount DESC, holding_id LIMIT 1) h ON true
     CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE connected)::int AS connected, count(*) FILTER (WHERE NOT connected AND contact_date = $2::date)::int AS missed
                         FROM contact WHERE customer_id = c.id AND channel = 'phone' AND contact_date > $2::date - 30 AND contact_date <= $2::date) t`, [customers, asOf]);
  return new Map(rows.map(({ customer, born, name, amount, matures, ...rest }) =>
    [customer, { ...rest, age: yearsBetween(born, asOf), maturing: name === null ? null : { name, amount, due_in: daysBetween(asOf, matures) } }]));
}

type Placed = Pick<Candidate, 'customer_id' | 'measure' | 'maturing' | 'missed_today'>;
/** 今天没接通过的放最后；30 天内有到期的在前，日子近的更前；再照活动的排法从大到小；都一样的按客户号。 */
export const arrange = <T extends Placed>(candidates: T[]): T[] => candidates.toSorted((a, b) =>
  Number(a.missed_today > 0) - Number(b.missed_today > 0)
  || (a.maturing?.due_in ?? Infinity) - (b.maturing?.due_in ?? Infinity) // 两边都没有的得 NaN，接着往下比
  || (b.measure ?? -Infinity) - (a.measure ?? -Infinity)
  || Number(a.customer_id) - Number(b.customer_id));

/** 一个活动的名单，排好了的。 */
async function candidates(context: OnRun, manager: string, name: string, left: Map<string, number>): Promise<Candidate[]> {
  if (left.get(name) === 0) return [];
  const { client, run } = context;
  const pending = await appointments(client, { manager });
  const [reached, measured] = await Promise.all([reachable(context, manager, pending), measures(context, manager, name)]);
  const listed = [...reached].filter(([, campaigns]) => campaigns.includes(name)).map(([customer]) => customer);
  return arrange([...await detailsOf(client, run.asOf, listed)].map(([customer, { maturing, connected, missed }]) => ({
    customer_id: customer, measure: measured.get(customer) ?? null, maturing,
    connected_calls: connected, missed_today: missed,
    other_campaigns: reached.get(customer)!.filter((k) => k !== name && left.get(k) !== 0).length,
  })));
}

/** 钱快到期、没有约过的，先后和名单一样。名额用完的活动不算，一个活动都不剩的不列：打不了。 */
function dueSoon({ campaigns }: OnRun['run'], reached: Reachable, left: Map<string, number>, details: Map<string, Details>, pending: Appointment[]): Home['due_soon'] {
  const booked = new Set(pending.map((a) => a.customer));
  const soon = arrange([...reached].flatMap(([customer, names]) => {
    const { age, maturing, missed } = details.get(customer)!;
    const open = campaigns.filter((c) => names.includes(c.campaign) && left.get(c.campaign) !== 0);
    return maturing === null || booked.has(customer) || open.length === 0 ? [] : [{ customer_id: customer, age, measure: null, maturing, missed_today: missed, open }];
  }));
  return { total: soon.length, customers: soon.slice(0, SOON_SHOWN).map(({ customer_id, age, maturing, open }) => (
    { customer_id, age, maturing, campaign: rank(open, 1, null).chosen[0]!.campaign, campaigns: open.length })) };
}

/** 排在这里是因为什么，和 arrange 的先后一致。 */
export function placeReason({ missed_today: missed, maturing, measure }: Candidate, order: CallList['order']): string {
  const place = maturing ? `${maturing.name}${maturing.due_in === 0 ? '今天' : ` ${maturing.due_in} 天后`}到期，30 天内有到期的排在前面`
    : order && measure !== null ? `${order.label} ${formatNumber(measure)}${order.unit === null ? '' : ` ${order.unit}`}，从大到小排` : '30 天内没有到期的，按客户号排';
  return missed > 0 ? `今天没接通过 ${missed} 次，排在最后几位；${place}` : place;
}

export function outreach(pool: Pool, stack = devStack) {
  /** 工号和活动都核对过，再做事。 */
  const within = <T>(manager: string, work: (context: OnRun) => Promise<T>) => onRun(pool, stack, async (context) => {
    await assertOperator(context.client, manager, 404);
    return work(context);
  });
  const known = ({ run }: OnRun, name: string) => {
    const campaign = run.campaigns.find((c) => c.campaign === name);
    if (!campaign) throw new Rejected(404, `没有 ${name} 这个活动`);
    return campaign;
  };

  return {
    /** 签入以后看到的：约好今天联系的，钱快到期的，和手上的活动。 */
    home: (manager: string): Promise<Home> => within(manager, async (context) => {
      const { client, run } = context;
      const pending = await appointments(client, { manager });
      const left = await quotaLeft(client, run);
      const reached = await reachable(context, manager, pending);
      const { rows: answered } = await client.query<{ campaign: string; customers: number }>(
        `SELECT campaign, count(*)::int AS customers FROM last_answer JOIN customer USING (customer_id) WHERE manager_id = $1 GROUP BY campaign`, [manager]);
      const due = pending.filter((a) => a.date <= run.asOf);
      const details = await detailsOf(client, run.asOf, [...due.map((a) => a.customer), ...reached.keys()]);
      return {
        release: run.releaseId, as_of: run.asOf,
        appointments: due.filter((a) => details.get(a.customer)!.missed < MAX_MISSED)
          .toSorted((a, b) => a.date.localeCompare(b.date) || (a.time ?? '24:00').localeCompare(b.time ?? '24:00') || Number(a.customer) - Number(b.customer))
          .map(({ customer, date, time, reason, campaign, kind }) => {
            const { age, demand, maturing } = details.get(customer)!;
            return {
              customer_id: customer, date, days_over: daysBetween(date, run.asOf), time, reason, kind, age, demand, maturing,
              campaign: campaign === null ? null : { name: campaign, label: run.campaigns.find((c) => c.campaign === campaign)?.label ?? campaign },
            };
          }),
        due_soon: dueSoon(run, reached, left, details, pending),
        campaigns: run.campaigns.filter((c) => c.inEffect && left.get(c.campaign) !== 0)
          .map(({ campaign }) => ({
            ...atHand(run, campaign, left), contacted: answered.find((a) => a.campaign === campaign)?.customers ?? 0,
            contactable: [...reached.values()].filter((campaigns) => campaigns.includes(campaign)).length,
          }))
          .toSorted((a, b) => a.days_left - b.days_left || (a.campaign < b.campaign ? -1 : 1)),
      };
    }),

    /** 一个活动名下还能联系的客户。 */
    list: (manager: string, name: string): Promise<CallList> => within(manager, async (context) => {
      const { client, run } = context;
      const { order = null } = known(context, name);
      const left = await quotaLeft(client, run);
      return { release: run.releaseId, as_of: run.asOf, ...atHand(run, name, left), order, customers: await candidates(context, manager, name, left) };
    }),

    /** 名单里的一位：为什么适合，为什么排在这里，核对了什么。已经离开名单的也看得到是因为什么。 */
    candidate: (manager: string, name: string, customerId: string): Promise<Candidacy> => within(manager, async (context) => {
      const { client, run } = context;
      const { order = null } = known(context, name);
      const customer = await ownCustomer(client, customerId, manager);
      const [appointment] = await appointments(client, { customer });
      const left = await quotaLeft(client, run);
      const { missed } = (await detailsOf(client, run.asOf, [customer])).get(customer)!;
      const [listed, explained] = await Promise.all([candidates(context, manager, name, left), evidence(run, customer, name)]);
      const at = listed.findIndex((c) => c.customer_id === customer);
      return {
        release: run.releaseId, as_of: run.asOf, customer_id: customer, ...explained,
        checks: checksOf(run.asOf, { appointment, missed, left: left.get(name) }),
        place: at < 0 ? null : { rank: at + 1, of: listed.length, reason: placeReason(listed[at]!, order) },
      };
    }),
  };
}
