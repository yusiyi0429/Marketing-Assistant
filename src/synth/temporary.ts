// 临时库，用完就删，不碰开发库。集成测试和对话回归用装好合成数据的，重放用空的。
import type { Client } from 'pg';
import { connect } from '../db/client.ts';
import { generate, type DatasetOptions } from './generate.ts';

/** 上次没删掉的先删掉。 */
export async function emptyDatabase(name: string): Promise<{ db: Client; drop: () => Promise<void> }> {
  const admin = await connect();
  await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${name}`);
  const db = await connect(name);
  const drop = async () => {
    await db.end();
    await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
    await admin.end();
  };
  return { db, drop };
}

export async function temporaryDatabase(name: string, dataset: DatasetOptions): Promise<{ db: Client; drop: () => Promise<void> }> {
  const made = await emptyDatabase(name);
  await generate(made.db, dataset);
  return made;
}
