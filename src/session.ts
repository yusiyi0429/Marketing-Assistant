// 一次谈话。客户经理和客户都只在这里进来一次，之后的请求、工具和模型都只认会话号，见实施计划第 10.2 节。
import type { Client, Pool } from 'pg';
import * as z from 'zod';
import type { Operator } from './api.ts';
import { onRun } from './engine/evaluate.ts';
import { devStack } from './engine/processes.ts';
import { assertCallable } from './outreach/standing.ts';
import { Rejected } from './rejected.ts';

/**
 * operatorId 是客户经理的工号。2026-12-30 以前的谈话没有记，是空的。
 * kind 是哪一种谈话：outreach 主动联系，inquiry 客户来问。M8 第 4 步以前输入客户号的没有写，当作 inquiry。
 * campaign 是从哪个活动的名单来的。
 */
export type Session = { id: string; customerId: string; operatorId: string | null; kind: 'outreach' | 'inquiry'; campaign: string | null };
const COLUMNS = `session_id AS id, customer_id AS "customerId", operator_id AS "operatorId", coalesce(kind, 'inquiry') AS kind, campaign`;

/** 可以签入的客户经理。 */
export const operators = async (pool: Pool): Promise<Operator[]> =>
  (await pool.query<Operator>('SELECT manager_id AS id, manager_name AS name FROM manager ORDER BY manager_id')).rows;

export async function assertOperator(db: Pool | Client, id: string, status: 400 | 404): Promise<void> {
  if ((await db.query('SELECT FROM manager WHERE manager_id = $1', [id])).rowCount === 0) throw new Rejected(status, '没有这个工号，请重新签入');
}

/** 客户要在自己名下。返回库里的客户号：前面多写了 0 的，拼进 IRI 就不是同一位了。 */
export async function ownCustomer(db: Pool | Client, customerId: string, operatorId: string): Promise<string> {
  if (!/^\d{1,18}$/.test(customerId)) throw new Rejected(400, '客户号是 1 到 18 位数字');
  const { rows: [found] } = await db.query<{ id: string } & Record<'manager' | 'name', string>>(
    'SELECT customer_id AS id, manager_id AS manager, manager_name AS name FROM customer JOIN manager USING (manager_id) WHERE customer_id = $1', [customerId]);
  if (!found) throw new Rejected(404, '没有这位客户，核对一下客户号');
  if (found.manager !== operatorId) throw new Rejected(403, `这位客户不在你名下，归客户经理${found.name}（${found.manager}）`);
  return found.id;
}

/** 从哪里开始谈。主动联系的，从活动的名单来的再写 campaign，从约定来的不写。客户来问的不写 campaign。 */
export type Entry = { kind: 'outreach' | 'inquiry'; campaign?: string | undefined };

/** 核对客户经理和客户都存在，客户在自己名下，建一个会话。主动联系的，打之前再核对一遍能不能联系。 */
export async function openSession(pool: Pool, customerId: string, operatorId: string, { kind, campaign }: Entry, stack = devStack): Promise<Session> {
  if (campaign !== undefined && kind !== 'outreach') throw new Rejected(400, '客户来问的不能写 campaign，从活动的名单来的 kind 要写 outreach');
  await assertOperator(pool, operatorId, 400);
  const customer = await ownCustomer(pool, customerId, operatorId);
  const create = async (db: Pool | Client) => (await db.query<Session>(
    `INSERT INTO app.session (customer_id, operator_id, kind, campaign) VALUES ($1, $2, $3, $4) RETURNING ${COLUMNS}`, [customer, operatorId, kind, campaign])).rows[0]!;
  if (kind === 'inquiry') return create(pool);
  return onRun(pool, stack, async (context) => {
    if (campaign !== undefined && !context.run.campaigns.some((c) => c.campaign === campaign)) throw new Rejected(400, `没有 ${campaign} 这个活动`);
    // 锁住客户：核对到一半有动作改了数据，前后几样就对不上
    await context.client.query('SELECT FROM customer WHERE customer_id = $1 FOR SHARE', [customer]);
    await assertCallable(context, customer, campaign ?? null);
    return create(context.client);
  });
}

export async function findSession(pool: Pool, id: string): Promise<Session> {
  const { rows } = z.uuid().safeParse(id).success
    ? await pool.query<Session>(`SELECT ${COLUMNS} FROM app.session WHERE session_id = $1`, [id])
    : { rows: [] };
  if (!rows[0]) throw new Rejected(404, '没有这次谈话，请重新开始');
  return rows[0];
}
