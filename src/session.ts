// 一通来电。客户号只在这里进来一次，之后的请求、工具和模型都只认会话号，见实施计划第 10.2 节。
import type { Pool } from 'pg';
import * as z from 'zod';
import { Rejected } from './rejected.ts';

export type Session = { id: string; customerId: string };

/** 核对客户存在，建一个会话。 */
export async function openSession(pool: Pool, customerId: string): Promise<Session> {
  if (!/^\d{1,18}$/.test(customerId)) throw new Rejected(400, '客户号是 1 到 18 位数字');
  const { rows } = await pool.query<Session>(
    `INSERT INTO app.session (customer_id) SELECT customer_id FROM customer WHERE customer_id = $1
     RETURNING session_id AS id, customer_id AS "customerId"`, [customerId],
  );
  if (!rows[0]) throw new Rejected(404, '没有这位客户，核对一下客户号');
  return rows[0];
}

export async function findSession(pool: Pool, id: string): Promise<Session> {
  const { rows } = z.uuid().safeParse(id).success
    ? await pool.query<Session>('SELECT session_id AS id, customer_id AS "customerId" FROM app.session WHERE session_id = $1', [id])
    : { rows: [] };
  if (!rows[0]) throw new Rejected(404, '没有这通来电，请重新输入客户号');
  return rows[0];
}
