// 一次谈话。客户经理和客户都只在这里进来一次，之后的请求、工具和模型都只认会话号，见实施计划第 10.2 节。
import type { Pool } from 'pg';
import * as z from 'zod';
import type { Operator } from './api.ts';
import { Rejected } from './rejected.ts';

/** operatorId 是客户经理的工号。2026-12-30 以前的来电没有记，是空的。 */
export type Session = { id: string; customerId: string; operatorId: string | null };
const COLUMNS = 'session_id AS id, customer_id AS "customerId", operator_id AS "operatorId"';

/** 可以签入的客户经理。 */
export const operators = async (pool: Pool): Promise<Operator[]> =>
  (await pool.query<Operator>('SELECT manager_id AS id, manager_name AS name FROM manager ORDER BY manager_id')).rows;

/** 核对客户经理和客户都存在，建一个会话。 */
export async function openSession(pool: Pool, customerId: string, operatorId: string): Promise<Session> {
  if (!/^\d{1,18}$/.test(customerId)) throw new Rejected(400, '客户号是 1 到 18 位数字');
  if (!(await operators(pool)).some((o) => o.id === operatorId)) throw new Rejected(400, '没有这个工号，请重新签入');
  const { rows } = await pool.query<Session>(
    `INSERT INTO app.session (customer_id, operator_id) SELECT customer_id, $2 FROM customer WHERE customer_id = $1 RETURNING ${COLUMNS}`, [customerId, operatorId],
  );
  if (!rows[0]) throw new Rejected(404, '没有这位客户，核对一下客户号');
  return rows[0];
}

export async function findSession(pool: Pool, id: string): Promise<Session> {
  const { rows } = z.uuid().safeParse(id).success
    ? await pool.query<Session>(`SELECT ${COLUMNS} FROM app.session WHERE session_id = $1`, [id])
    : { rows: [] };
  if (!rows[0]) throw new Rejected(404, '没有这通来电，请重新输入客户号');
  return rows[0];
}
