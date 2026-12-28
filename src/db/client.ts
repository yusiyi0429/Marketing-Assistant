import { readFileSync } from 'node:fs';
import pg from 'pg';
import { PG } from '../config.ts';

// DATE 按字符串取回。驱动默认把它转成本地时区的 Date 对象，换个时区就可能差一天。
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);

export async function connect(database = PG.database): Promise<pg.Client> {
  const client = new pg.Client({ ...PG, database });
  await client.connect();
  return client;
}

/** 几件事同时查库时用。一个连接同时只能跑一条查询。 */
export const openPool = (): pg.Pool => new pg.Pool(PG);

/** 建运行数据的表，已经有的不动。 */
export async function createAppTables(client: pg.Client): Promise<void> {
  await client.query(readFileSync(new URL('app.sql', import.meta.url), 'utf8'));
}
