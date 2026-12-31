// 处置候选、改定义、写进文件都要过的几道：容器里不能写，写明是谁，一次只做一件。
import type { Client, Pool } from 'pg';
import type { Stack } from '../engine/processes.ts';
import { currentRun } from '../engine/release.ts';
import { Rejected } from '../rejected.ts';
import { LOCK } from './store.ts';

export function deskOn(pool: Pool, stack: Stack) {
  const readOnly = stack.checker.keeper === undefined ? null : '在容器里运行，文件在镜像里，写了也留不住。到本机的工作目录里做';

  async function connected<T>(work: (client: Client) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
      return await work(client);
    } finally {
      client.release();
    }
  }
  const alone = <T>(operatorId: string, work: (client: Client) => Promise<T>): Promise<T> => connected(async (client) => {
    if (readOnly !== null) throw new Rejected(409, readOnly);
    await client.query('BEGIN');
    try {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [LOCK]);
      await assertOperator(client, operatorId);
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    }
  });
  async function assertOperator(client: Client, operatorId: string): Promise<void> {
    const { rowCount } = await client.query('SELECT FROM app.operator WHERE operator_id = $1', [operatorId]);
    if (rowCount === 0) throw new Rejected(400, '没有这个工号，请重新签入');
  }
  async function running(client: Client) {
    const run = await currentRun(client);
    if (!run) throw new Rejected(409, '还没有生效的发布，先执行 pnpm stack:up');
    return run;
  }
  return { readOnly, connected, alone, assertOperator, running };
}
