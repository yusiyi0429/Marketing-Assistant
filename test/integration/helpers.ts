// 集成测试共用的几样东西。
import type { Client } from 'pg';
import { expect } from 'vitest';
import { connect } from '../../src/db/client.ts';
import { generate, type DatasetOptions } from '../../src/synth/generate.ts';

export { inParallel } from '../../src/parallel.ts';
export { customersFrom } from '../../src/sparql.ts';

/** 装好数据的临时库，不碰开发库。上次没删掉的先删掉。 */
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

/** 两边圈出的客户必须相同。对不上时只列差集的前 5 个，不把整个名单打出来。 */
export function expectSameCustomers(actual: string[], expected: string[], what = ''): void {
  const [a, b] = [new Set(actual), new Set(expected)];
  const extra = [...a].filter((id) => !b.has(id));
  const missing = [...b].filter((id) => !a.has(id));
  expect({ 人数: a.size, 多圈: extra.length, 漏圈: missing.length, 例子: [...extra.slice(0, 5), ...missing.slice(0, 5)] }, what)
    .toEqual({ 人数: b.size, 多圈: 0, 漏圈: 0, 例子: [] });
}
