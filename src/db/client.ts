import pg from 'pg';
import { PG } from '../config.ts';

// DATE 按字符串取回。驱动默认把它转成本地时区的 Date 对象，换个时区就可能差一天。
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);

export async function connect(database = PG.database): Promise<pg.Client> {
  const client = new pg.Client({ ...PG, database });
  await client.connect();
  return client;
}
