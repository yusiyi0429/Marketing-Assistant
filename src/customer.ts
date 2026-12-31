// 这位客户的资料，给客户经理看，见实施计划第 10.2 节。只查会话里的这位客户，不进工具，模型拿不到。
import type { Pool } from 'pg';
import type { Customer } from './api.ts';
import { daysBetween, yearsBetween } from './dates.ts';
import { isExpired } from './inquiry/fit.ts';
import { appointments } from './outreach/standing.ts';
import type { Session } from './session.ts';

/** json_agg 里的日期是 YYYY-MM-DD 字符串。 */
type Row = Pick<Customer, 'risk_level' | 'opted_out' | 'assets'> & {
  as_of: string;
  birth_date: string;
  open_date: string;
  assessment_date: string | null;
  holdings: { name: string; amount: number | null; matures: string | null }[];
  contacts: (Omit<Customer['contacts'][number], 'days_ago'> & { on: string })[];
};

/** 一条查询取齐，几块资料出自同一个时刻、同一个基准日。约定另外查，办完没有只有一处说了算；这次谈话自己约的不算。 */
export async function customerOf(pool: Pool, { id, customerId }: Session): Promise<Customer> {
  const { rows } = await pool.query<Row>(
    `SELECT r.as_of, c.birth_date, c.open_date, c.assessment_date, c.risk_level, c.marketing_opt_out AS opted_out,
       (SELECT coalesce(json_agg(h), '[]') FROM (
          SELECT p.product_name AS name, CASE WHEN p.product_class <> 'CreditCard' THEN amount END AS amount, maturity_date AS matures
          FROM holding JOIN product p USING (product_id) WHERE customer_id = c.customer_id
          ORDER BY maturity_date NULLS LAST, amount DESC) h) AS holdings,
       (SELECT coalesce(json_agg(a), '[]') FROM (
          SELECT to_char(month, 'YYYY-MM') AS month, avg_aum AS average FROM asset_monthly WHERE customer_id = c.customer_id
            AND month >= date_trunc('month', r.as_of) - INTERVAL '6 months' AND month < date_trunc('month', r.as_of)
          ORDER BY asset_monthly.month) a) AS assets,
       (SELECT coalesce(json_agg(t), '[]') FROM (
          SELECT channel, connected, contact_date AS on FROM contact WHERE customer_id = c.customer_id
            AND contact_date > r.as_of - 90 AND contact_date <= r.as_of
          ORDER BY contact_date DESC, contact_id DESC) t) AS contacts
     FROM customer c CROSS JOIN app.active_run r WHERE c.customer_id = $1`, [customerId],
  );
  const [appointment] = await appointments(pool, { customer: customerId }, id);
  const { as_of: asOf, birth_date: born, open_date: opened, assessment_date: assessed, holdings, contacts, ...rest } = rows[0]!;
  return {
    ...rest,
    assessed_days_ago: assessed === null ? null : daysBetween(assessed, asOf), assessment_expired: assessed !== null && isExpired(assessed, asOf),
    age: yearsBetween(born, asOf), open_years: yearsBetween(opened, asOf), open_days: daysBetween(opened, asOf),
    holdings: holdings.map(({ matures, ...h }) => ({ ...h, due_in: matures === null ? null : daysBetween(asOf, matures) })),
    contacts: contacts.map(({ on, ...t }) => ({ ...t, days_ago: daysBetween(on, asOf) })),
    appointment: appointment ? { date: appointment.date, time: appointment.time, reason: appointment.reason } : null,
  };
}
