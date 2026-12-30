import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { connect, createAppTables } from '../../src/db/client.ts';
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

describe('升级旧库', () => {
  const database = `upgrade_test_${process.pid}`;
  let admin: Client;
  let db: Client;

  beforeAll(async () => {
    admin = await connect();
    await admin.query(`CREATE DATABASE ${database}`);
    db = await connect(database);
    await generate(db, { customers: 10, seed: 1, asOf: '2026-12-28' });
  });
  afterAll(async () => {
    await db.end();
    await admin.query(`DROP DATABASE ${database}`);
    await admin.end();
  });

  /** 动作要写的两张表的样子：列、约束、索引。 */
  const shape = async () => (await db.query(`
    SELECT table_name, column_name AS what, concat_ws(' ', data_type, is_nullable, column_default, identity_generation, identity_start) AS how
    FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ('feedback', 'contact')
    UNION ALL SELECT conrelid::regclass::text, 'constraint', pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid IN ('feedback'::regclass, 'contact'::regclass)
    UNION ALL SELECT tablename, 'index', regexp_replace(indexdef, 'INDEX \\S+', 'INDEX') FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('feedback', 'contact')
    ORDER BY 1, 2, 3`)).rows;
  /** 2026-12-30 以前的版本启动时建的表。 */
  const oldVersion = () => db.query(`CREATE TABLE IF NOT EXISTS app.feedback (
    feedback_id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY, session_id UUID NOT NULL REFERENCES app.session, campaign TEXT NOT NULL, rule_id TEXT NOT NULL,
    rule_version INTEGER NOT NULL, outcome TEXT NOT NULL CHECK (outcome IN ('accepted', 'declined', 'callback', 'not_mentioned')), note TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  /** 那时候的业务表：没有 feedback，触达没有自动编号。 */
  const withoutActions = () => db.query('DROP TABLE feedback; ALTER TABLE contact ALTER COLUMN contact_id DROP IDENTITY');
  const record = (customer: string, campaign: string, at = 'now()') => db.query(
    `WITH s AS (INSERT INTO app.session (customer_id) VALUES (${customer}) RETURNING session_id)
     INSERT INTO app.feedback (session_id, campaign, rule_id, rule_version, outcome, created_at) SELECT session_id, $1, 'R-1', 1, 'accepted', ${at} FROM s`, [campaign]);
  const moved = async () => (await db.query('SELECT customer_id, campaign, outcome, feedback_date FROM feedback ORDER BY feedback_id')).rows;

  test('旧的反馈搬过来，表和新建的一样。数据重新生成过的，那之前的客户不填。旧版本再跑过，又记了的，接着搬', async () => {
    const fresh = await shape();
    await withoutActions();
    await oldVersion();
    await record('1', 'Before', "now() - interval '1 day'");
    await record('2', 'After');
    await createAppTables(db);
    expect(await shape()).toEqual(fresh);
    const before = [{ customer_id: null, campaign: 'Before', outcome: 'accepted', feedback_date: null }, { customer_id: '2', campaign: 'After', outcome: 'accepted', feedback_date: null }];
    expect(await moved()).toEqual(before);

    await oldVersion();
    await createAppTables(db); // 空的，也不能报错
    await oldVersion();
    await record('3', 'Again');
    await createAppTables(db);
    expect(await moved()).toEqual([...before, { customer_id: '3', campaign: 'Again', outcome: 'accepted', feedback_date: null }]);
    expect((await db.query("SELECT to_regclass('app.feedback') AS old")).rows).toEqual([{ old: null }]);
  });

  test('还没有反馈表的更早的库，也补成一样的', async () => {
    const fresh = await shape();
    await withoutActions();
    await createAppTables(db);
    expect(await shape()).toEqual(fresh);
  });

  test('列已经有了的，不用等正在用这几张表的事务', async () => {
    const reader = await connect(database);
    await reader.query('BEGIN');
    await reader.query('SELECT FROM app.session, app.message, contact, feedback');
    await db.query("SET lock_timeout = '2s'");
    await createAppTables(db);
    await db.query('RESET lock_timeout');
    await reader.query('COMMIT');
    await reader.end();
  });
});

describe('开发库里的数据', () => {
  let db: Client;
  beforeAll(async () => { db = await connect(); });
  afterAll(() => db.end());

  test('每个活动都有人能联系，有人适合但不能联系，也有人不适合', async () => {
    const { as_of: asOf, customers } = (await db.query<{ as_of: string; customers: number }>('SELECT as_of, customers FROM app.dataset_info')).rows[0]!;
    for (const campaign of Object.keys(ORACLE)) {
      const { suitable, contactable } = await countMatches(db, asOf, campaign);
      expect(contactable, campaign).toBeGreaterThan(0);
      expect(contactable, campaign).toBeLessThan(suitable);
      expect(suitable, campaign).toBeLessThan(customers);
    }
  });
});
