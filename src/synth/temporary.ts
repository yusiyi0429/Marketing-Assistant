// 装好合成数据的临时库，用完就删，不碰开发库。集成测试和对话回归用。
import type { Client } from 'pg';
import { connect } from '../db/client.ts';
import { generate, type DatasetOptions } from './generate.ts';

/** 上次没删掉的先删掉。 */
export async function temporaryDatabase(name: string, dataset: DatasetOptions): Promise<{ db: Client; drop: () => Promise<void> }> {
  const admin = await connect();
  await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${name}`);
  const db = await connect(name);
  await generate(db, dataset);
  const drop = async () => {
    await db.end();
    await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
    await admin.end();
  };
  return { db, drop };
}
