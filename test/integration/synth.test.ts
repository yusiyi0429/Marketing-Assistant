import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { connect } from '../../src/db/client.ts';
import { generate, summarize } from '../../src/synth/generate.ts';
import { goldenCustomers } from '../../src/synth/golden.ts';
import { countMatches, judge, ORACLE } from '../oracle.ts';

describe('生成器（在临时库里跑，不碰开发库的数据）', () => {
  const database = `synth_test_${process.pid}`;
  let admin: Client;
  let db: Client;

  beforeAll(async () => {
    admin = await connect();
    await admin.query(`CREATE DATABASE ${database}`);
    db = await connect(database);
  });
  afterAll(async () => {
    await db.end();
    await admin.query(`DROP DATABASE ${database}`);
    await admin.end();
  });

  test('同一个种子生成两次，各表行数和内容校验和相同；换种子就不同', async () => {
    const options = { customers: 2_000, seed: 7, asOf: '2026-12-28' };
    await generate(db, options);
    const first = await summarize(db);
    await generate(db, options);
    expect(await summarize(db)).toEqual(first);

    await generate(db, { ...options, seed: 8 });
    const other = await summarize(db);
    // 产品目录是固定的，不随种子变
    for (const [i, t] of first.entries()) expect(other[i]!.checksum === t.checksum, t.table).toBe(t.table === 'product');
  });

  // 换基准日时预期仍要成立：平年 2 月底、闰日、3 月 1 日最容易算错年龄和月份
  test.each(['2026-12-28', '2027-02-28', '2027-03-01', '2028-02-29'])('黄金客户的预期与手写 SQL 一致，基准日 %s', async (asOf) => {
    await generate(db, { customers: 1, seed: 1, asOf });
    const golden = goldenCustomers(asOf);
    const suitable = new Map(golden.map((c) => [String(c.id), [] as string[]]));
    for (const campaign of Object.keys(ORACLE)) {
      for (const v of await judge(db, asOf, campaign, 900_000_001)) {
        if (v.eligible && v.allowed) suitable.get(v.customer_id)!.push(campaign);
        const focus = golden.find((c) => String(c.id) === v.customer_id)!.focus;
        if (focus?.campaign === campaign) {
          expect(v.eligible ? (v.allowed ? 'suitable' : 'blocked') : 'ineligible', `${v.customer_id} ${campaign}`).toBe(focus.outcome);
        }
      }
    }
    for (const c of golden) expect(suitable.get(String(c.id))!.sort(), `${c.id} ${c.note}`).toEqual([...c.suitable].sort());
  });

  test.each([
    { customers: 0, seed: 1, asOf: '2026-12-28' },
    { customers: 10, seed: 1.5, asOf: '2026-12-28' },
    { customers: 10, seed: 1, asOf: '2026-02-30' },
  ])('参数不合法时报错：%j', async (options) => {
    await expect(generate(db, options)).rejects.toThrow();
  });
});

describe('开发库里的数据', () => {
  let db: Client;
  beforeAll(async () => { db = await connect(); });
  afterAll(() => db.end());

  test('每个活动都有人适合，也都有人不适合', async () => {
    const { as_of: asOf, customers } = (await db.query<{ as_of: string; customers: number }>('SELECT as_of, customers FROM app.dataset_info')).rows[0]!;
    for (const campaign of Object.keys(ORACLE)) {
      const { suitable } = await countMatches(db, asOf, campaign);
      expect(suitable, campaign).toBeGreaterThan(0);
      expect(suitable, campaign).toBeLessThan(customers);
    }
  });
});
