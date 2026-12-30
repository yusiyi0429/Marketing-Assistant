import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { connect } from '../../src/db/client.ts';
import { checkQuality, type CheckResult } from '../../src/quality/check.ts';
import { loadBindings, type TableBinding } from '../../src/semantic/bindings.ts';
import { loadConstraints, type Constraint } from '../../src/semantic/constraints.ts';
import { loadVocabulary, type Vocabulary } from '../../src/semantic/vocabulary.ts';

let db: Client;
let bindings: TableBinding[];
let constraints: Constraint[];
let vocabulary: Vocabulary;

beforeAll(async () => {
  [db, bindings, constraints, vocabulary] = await Promise.all([connect(), loadBindings(), loadConstraints(), loadVocabulary()]);
});
afterAll(() => db.end());

const run = () => checkQuality(db, bindings, constraints, vocabulary);
const failures = (results: CheckResult[]) => results.filter((r) => r.status === 'fail').map((r) => [r.check, r.bad, r.detail]);

/** 在事务里塞进脏数据，检查完就回滚，开发库不留痕迹。 */
async function withDirtyRows(sql: string, check: (results: CheckResult[]) => void): Promise<void> {
  await db.query('BEGIN');
  try {
    await db.query(sql);
    check(await run());
  } finally {
    await db.query('ROLLBACK');
  }
}

describe('数据质量检查', () => {
  test('现有数据没有不合格；可空列报出空值比例，和 SQL 直接数的相同', async () => {
    const results = await run();
    expect(failures(results)).toEqual([]);
    const risk = results.find((r) => r.check === 'Customer.riskLevel:null')!;
    const { rows } = await db.query<{ total: number; nulls: number }>('SELECT count(*)::int AS total, (count(*) - count(risk_level))::int AS nulls FROM customer');
    expect(risk).toMatchObject({ status: 'info', total: rows[0]!.total, bad: rows[0]!.nulls });
    expect(risk.bad / risk.total).toBeGreaterThan(0.02);
    expect(risk.bad / risk.total).toBeLessThan(0.04);
  });

  test('拦住本体里没有的产品类名；只写到“产品”这一级也不行', () => withDirtyRows(
    `INSERT INTO product (product_id, product_class, product_name, on_sale) VALUES (9001, 'GoldBar', '实物金条', true), (9002, 'GoldBar', '金币', true), (9003, 'Product', '未分类产品', true)`,
    (results) => expect(failures(results)).toEqual([['Product:class_name', 3, 'GoldBar × 2，Product × 1']]),
  ));

  test('拦住枚举以外的取值和超出范围的值', () => withDirtyRows(
    `INSERT INTO customer VALUES (800000001, '1980-01-01', '2020-01-01', 9, false, NULL, '1001');
     INSERT INTO contact VALUES (800000001, 800000001, 'fax', '2026-12-01');
     INSERT INTO holding VALUES (800000001, 800000001, 1, -5, NULL)`,
    (results) => expect(failures(results).sort()).toEqual([
      ['Contact.channel:enum', 1, 'fax × 1'],
      ['Customer.riskLevel:range', 1, '9 × 1'],
      ['Holding.amount:range', 1, '-5.00 × 1'],
    ]),
  ));

  test('必填列出现空值时不合格', () => withDirtyRows(
    `ALTER TABLE contact ALTER COLUMN channel DROP NOT NULL;
     INSERT INTO contact VALUES (800000001, 900000001, NULL, '2026-12-01')`,
    (results) => expect(failures(results)).toEqual([['Contact.channel:null', 1, null]]),
  ));

  test('约束了没有绑定的属性时报错，不当作查过了', async () => {
    const stray: Constraint = { class: 'Customer', property: 'age', required: true, oneOf: null, min: null, max: null };
    await expect(checkQuality(db, bindings, [...constraints, stray], vocabulary)).rejects.toThrow('Customer.age');
  });
});
