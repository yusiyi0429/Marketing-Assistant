// 集成测试共用的几样东西。
import type { Client } from 'pg';
import { expect } from 'vitest';
import { DATA_NS } from '../../src/config.ts';
import { connect } from '../../src/db/client.ts';
import { streamKeys } from '../../src/sparql.ts';
import { generate, type DatasetOptions } from '../../src/synth/generate.ts';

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

/** 一条只取客户的查询圈出的全部客户号。 */
export async function customersFrom(endpoint: string, query: string): Promise<string[]> {
  const customers: string[] = [];
  for await (const batch of streamKeys(endpoint, query, `${DATA_NS}customer/`)) customers.push(...batch);
  return customers;
}

/** 两边圈出的客户必须相同。对不上时只列差集的前 5 个，不把整个名单打出来。 */
export function expectSameCustomers(actual: string[], expected: string[], what = ''): void {
  const [a, b] = [new Set(actual), new Set(expected)];
  const extra = [...a].filter((id) => !b.has(id));
  const missing = [...b].filter((id) => !a.has(id));
  expect({ 人数: a.size, 多圈: extra.length, 漏圈: missing.length, 例子: [...extra.slice(0, 5), ...missing.slice(0, 5)] }, what)
    .toEqual({ 人数: b.size, 多圈: 0, 漏圈: 0, 例子: [] });
}

/** 同时最多跑 8 个，结果按原来的先后。 */
export async function inParallel<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await work(items[i]!);
    }
  }));
  return results;
}
