import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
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
    // 产品目录和客户经理名单是固定的，不随种子变
    for (const [i, t] of first.entries()) expect(other[i]!.checksum === t.checksum, t.table).toBe(['product', 'manager'].includes(t.table));
  });

  test('客户平均分给客户经理，每位 500 位，黄金客户都归 1001；人少的也有前三位', async () => {
    await generate(db, { customers: 2_000, seed: 7, asOf: '2026-12-28' });
    const { rows } = await db.query(`SELECT m.*, count(*) FILTER (WHERE customer_id < 900000001)::int AS own, count(*) FILTER (WHERE customer_id > 900000000)::int AS golden
      FROM manager m JOIN customer USING (manager_id) GROUP BY manager_id ORDER BY manager_id`);
    expect(rows).toEqual([['1001', '林晓'], ['1002', '周宁'], ['1003', '陈默'], ['1004', expect.any(String)]].map(([id, name], i) =>
      ({ manager_id: id, manager_name: name, own: 500, golden: i === 0 ? goldenCustomers('2026-12-28').length : 0 })));
    await generate(db, { customers: 10, seed: 7, asOf: '2026-12-28' });
    expect((await db.query('SELECT manager_id FROM manager ORDER BY 1')).rows.map((r) => r.manager_id)).toEqual(['1001', '1002', '1003']);
  });

  test('风险等级和测评日期一起有、一起空，测评不早于开户、不晚于基准日；理财和基金都不超过客户的等级，没有等级的一笔都没有', async () => {
    await generate(db, { customers: 20_000, seed: 7, asOf: '2026-12-28' });
    const { rows: [c] } = await db.query(`SELECT count(*) FILTER (WHERE (risk_level IS NULL) <> (assessment_date IS NULL))::int AS odd,
        count(*) FILTER (WHERE assessment_date NOT BETWEEN open_date AND '2026-12-28')::int AS impossible,
        avg((assessment_date <= DATE '2025-12-28')::int) FILTER (WHERE risk_level IS NOT NULL)::float AS expired
      FROM customer WHERE customer_id < 900000001`);
    expect(c).toMatchObject({ odd: 0, impossible: 0 });
    expect(c.expired).toBeGreaterThan(0.14);
    expect(c.expired).toBeLessThan(0.16);
    const { rows: held } = await db.query(`SELECT c.risk_level AS customer, max(p.risk_level) AS product FROM holding JOIN customer c USING (customer_id) JOIN product p USING (product_id)
      WHERE p.product_class IN ('WealthProduct', 'Fund') GROUP BY 1 ORDER BY 1`);
    expect(held).toEqual([[1, 1], [2, 2], [3, 3], [4, 4], [5, 4]].map(([customer, product]) => ({ customer, product })));
  });

  test('最近答复：每位客户对每个活动一行，取最后一条采纳、婉拒或约时间', async () => {
    await generate(db, { customers: 1, seed: 1, asOf: '2026-12-28' });
    await db.query('TRUNCATE feedback RESTART IDENTITY');
    await db.query(`INSERT INTO feedback (customer_id, session_id, campaign, rule_id, rule_version, outcome, feedback_date)
      SELECT c, gen_random_uuid(), campaign, 'R-0', 0, outcome, d::date FROM (VALUES
        (1, 'A', 'declined', '2026-12-20'), (1, 'A', 'accepted', '2026-12-01'), (1, 'A', 'not_mentioned', '2026-12-27'), (1, 'B', 'callback', NULL),
        (1, 'C', 'not_mentioned', '2026-12-27'), (900000001, 'A', 'declined', '2026-12-26'), (NULL, 'A', 'declined', '2026-12-26')) AS f (c, campaign, outcome, d)`);
    expect((await db.query('SELECT feedback_id AS id, customer_id AS customer, campaign, outcome, feedback_date AS on FROM last_answer ORDER BY 1')).rows).toEqual([
      { id: 2, customer: '1', campaign: 'A', outcome: 'accepted', on: '2026-12-01' }, // 后记的为准，不看日期
      { id: 4, customer: '1', campaign: 'B', outcome: 'callback', on: null },
      { id: 6, customer: '900000001', campaign: 'A', outcome: 'declined', on: '2026-12-26' },
    ]);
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
  });
  beforeEach(async () => {
    await generate(db, { customers: 10, seed: 1, asOf: '2026-12-28' });
    await db.query('TRUNCATE feedback RESTART IDENTITY'); // 黄金客户的，这里用不着
  });
  afterAll(async () => {
    await db.end();
    await admin.query(`DROP DATABASE ${database}`);
    await admin.end();
  });

  /** 动作要写的两张表、客户经理和会话的样子：列、约束、索引。 */
  const shape = async () => (await db.query(`
    SELECT table_name, column_name AS what, concat_ws(' ', data_type, is_nullable, column_default, identity_generation, identity_start) AS how
    FROM information_schema.columns WHERE (table_schema, table_name) IN (('public', 'feedback'), ('public', 'contact'), ('public', 'manager'), ('app', 'session'))
    UNION ALL SELECT conrelid::regclass::text, 'constraint', pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid IN ('feedback'::regclass, 'contact'::regclass, 'manager'::regclass, 'app.session'::regclass)
    UNION ALL SELECT tablename, 'index', regexp_replace(indexdef, 'INDEX \\S+', 'INDEX') FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('feedback', 'contact', 'manager')
    ORDER BY 1, 2, 3`)).rows;
  /** 2026-12-30 以前的版本启动时建的表。 */
  const oldVersion = () => db.query(`CREATE TABLE IF NOT EXISTS app.feedback (
    feedback_id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY, session_id UUID NOT NULL REFERENCES app.session, campaign TEXT NOT NULL, rule_id TEXT NOT NULL,
    rule_version INTEGER NOT NULL, outcome TEXT NOT NULL CHECK (outcome IN ('accepted', 'declined', 'callback', 'not_mentioned')), note TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  /** M8 第 1 步的库：没有客户经理，会话的工号指着 app.operator，触达和反馈没有后加的列。 */
  const withoutManagers = () => db.query(`
    DROP VIEW IF EXISTS last_answer;
    DROP TABLE IF EXISTS appointment, inquiry;
    ALTER TABLE customer DROP COLUMN manager_id, DROP COLUMN assessment_date;
    DROP TABLE manager;
    ALTER TABLE feedback DROP COLUMN decline_reason;
    ALTER TABLE contact DROP COLUMN connected;
    ALTER TABLE app.session DROP COLUMN kind, DROP COLUMN campaign, DROP COLUMN needs, ADD FOREIGN KEY (operator_id) REFERENCES app.operator`);
  /** 更早的业务表：没有 feedback，触达没有自动编号。 */
  const withoutActions = async () => {
    await withoutManagers();
    await db.query('DROP TABLE feedback; ALTER TABLE contact ALTER COLUMN contact_id DROP IDENTITY');
  };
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

  test('M8 第 1 步的库：客户经理沿用以前的三位，记过的来电、触达和反馈都还在', async () => {
    const fresh = await shape();
    await withoutManagers();
    await db.query(`INSERT INTO app.session (customer_id, operator_id) VALUES (1, '1002');
      INSERT INTO contact (customer_id, channel, contact_date) VALUES (1, 'phone', '2026-12-20');
      INSERT INTO feedback (customer_id, session_id, campaign, rule_id, rule_version, outcome) VALUES (1, gen_random_uuid(), 'A', 'R-1', 1, 'declined')`);
    const kept = async () => (await db.query(`SELECT (SELECT count(*) FROM app.session) AS sessions, (SELECT count(*) FROM contact) AS contacts, (SELECT count(*) FROM feedback) AS feedbacks`)).rows;
    const before = await kept();
    await createAppTables(db);
    await createAppTables(db); // 再执行一次也不出错
    expect(await shape()).toEqual(fresh);
    expect(await kept()).toEqual(before);
    expect((await db.query('SELECT * FROM manager ORDER BY 1')).rows).toEqual([['1001', '林晓'], ['1002', '周宁'], ['1003', '陈默']].map(([id, name]) => ({ manager_id: id, manager_name: name })));
    expect((await db.query('SELECT count(*)::int AS n FROM contact WHERE NOT connected')).rows).toEqual([{ n: 0 }]);
    await generate(db, { customers: 10, seed: 1, asOf: '2026-12-28' }); // 接着重新造数也行
  });

  test('M8 第 3 步的库：会话补上客户的需要，跑两遍，记过的会话原样还在', async () => {
    const fresh = await shape();
    await db.query('ALTER TABLE app.session DROP COLUMN needs');
    await db.query("INSERT INTO app.session (customer_id, operator_id, kind, campaign) VALUES (1, '1001', 'outreach', 'PensionWeek'), (2, '1001', NULL, NULL)");
    const sessions = async () => (await db.query('SELECT * FROM app.session ORDER BY session_id')).rows;
    const before = await sessions();
    await createAppTables(db);
    await createAppTables(db);
    expect(await shape()).toEqual(fresh);
    expect(await sessions()).toEqual(before.map((s) => ({ ...s, needs: null })));
  });

  test('列已经有了的，不用等正在用这几张表的事务', async () => {
    const reader = await connect(database);
    await reader.query('BEGIN');
    await reader.query('SELECT FROM app.session, app.message, contact, feedback, manager');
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
