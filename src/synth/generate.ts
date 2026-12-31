// 合成数据生成器。同一个种子、同一个规模、同一个基准日，每次生成的内容相同。
import { readFileSync } from 'node:fs';
import type { Client } from 'pg';
import { assertDate, firstOfMonth } from '../dates.ts';
import { createAppTables } from '../db/client.ts';
import { goldenCustomers, insertGolden } from './golden.ts';
import { FIRST_MANAGER, managerCount, managers } from './managers.ts';
import { PRODUCTS } from './products.ts';

export type DatasetOptions = { customers: number; seed: number; asOf: string };

/** 基准日是写死的，不取系统日期：换一天，“30 天内到期”这类窗口就对不上数据了。 */
export const DEFAULT_DATASET: DatasetOptions = { customers: 100_000, seed: 42, asOf: '2026-12-28' };

export const TABLES = ['manager', 'customer', 'product', 'holding', 'contact', 'txn', 'asset_monthly'] as const;

const sqlFile = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');

function validate({ customers, seed, asOf }: DatasetOptions): void {
  // 上限保证随机生成的主键都小于黄金客户用的 900000001
  if (!Number.isInteger(customers) || customers < 1 || customers > 10_000_000) throw new Error(`客户数要在 1 到 10000000 之间：${customers}`);
  if (!Number.isInteger(seed) || seed < 0 || seed > 1_000_000) throw new Error(`种子要在 0 到 1000000 之间：${seed}`);
  assertDate(asOf);
}

function inserts({ customers, seed, asOf }: DatasetOptions): string[] {
  const day = `DATE '${asOf}'`;
  // [0, 1) 上的伪随机数，只由种子、键、用途编号决定，和行的先后、执行计划都无关。
  // 用途编号每处取值各用一个，同一个编号配同一个键总是得到同一个数。
  const rnd = (key: string, use: number) =>
    `((hashint8extended((${key})::bigint, ${seed * 1000 + use}) & 9007199254740991)::float8 / 9007199254740992)`;
  /** 0 到 n-1 的整数。skew 大于 1 时偏向 0。 */
  const int = (key: string, use: number, n: number, skew = 1) => `floor(power(${rnd(key, use)}, ${skew}) * ${n})::int`;

  // 每位客户最多 11 条持有记录：槽位、类、持有概率、金额下限、上限、偏斜（越大越集中在下限）、有没有到期日
  const slots = [
    ['DemandDeposit', 0.9, 100, 600_000, 8, false],
    ['DemandDeposit', 0.25, 100, 300_000, 8, false],
    ['LumpSumDeposit', 0.25, 5_000, 500_000, 3, true],
    ['LumpSumDeposit', 0.1, 5_000, 300_000, 3, true],
    ['InstallmentDeposit', 0.08, 1_000, 60_000, 2, true],
    ['TimeDeposit', 0.05, 200_000, 1_000_000, 3, true],
    ['WealthProduct', 0.22, 10_000, 1_000_000, 4, true],
    ['WealthProduct', 0.08, 10_000, 500_000, 4, true],
    ['Fund', 0.18, 1_000, 300_000, 4, false],
    ['Fund', 0.07, 1_000, 200_000, 4, false],
    ['CreditCard', 0.45, 5_000, 200_000, 3, false],
  ] as const;
  const slotRows = slots.map(([cls, p, lo, hi, skew, matures], i) => `(${i + 1}, '${cls}', ${p}, ${lo}, ${hi}, ${skew}, ${matures})`);
  const holdingKey = 'c.customer_id * 100 + s.slot';

  const holdersOf = (cls: 'CreditCard' | 'Fund') => `(
      SELECT DISTINCT h.customer_id, c.open_date
      FROM holding h JOIN product p USING (product_id) JOIN customer c USING (customer_id)
      WHERE p.product_class = '${cls}')`;
  // 交易流水每位客户最多 31 条，四种交易各占一段槽位；开户之前的不要
  const txn = (kind: string, firstSlot: number, select: string) => `
    INSERT INTO txn (txn_id, customer_id, txn_date, amount, kind)
    SELECT (customer_id - 1) * 31 + ${firstSlot} + n - 1, customer_id, txn_date, round(amount::numeric, 2), '${kind}'
    FROM (${select}) t
    WHERE txn_date >= open_date`;
  const txnKey = 'c.customer_id * 100 + n';

  const months = [1, 2, 3, 4, 5, 6].map((ago) => `(${ago}, DATE '${firstOfMonth(asOf, -ago)}')`);

  return [
    `INSERT INTO manager (manager_id, manager_name)
    VALUES ${managers(customers).map((m) => `('${m.id}', '${m.name}')`).join(', ')}`,

    // 16 到 85 岁；开户在 15 年之内；风险等级约 3% 为空；约 8% 谢绝营销；客户经理挨个轮着分。
    // 测评日期：有风险等级的里约 15% 满了 12 个月，过期不超过两年，也不早于开户。
    // 开户不满一年的不会过期，约占十五分之一，其余的多摊一点，合起来是 15%
    `INSERT INTO customer (customer_id, birth_date, open_date, risk_level, marketing_opt_out, assessment_date, manager_id)
    SELECT i, birth_date, open_date, risk_level, marketing_opt_out,
           CASE WHEN risk_level IS NOT NULL THEN greatest(open_date, CASE
             WHEN open_date <= expired AND ${rnd('i', 6)} < 0.15 * 15 / 14 THEN expired - ${int('i', 7, 730)}
             ELSE expired + 1 + floor(${rnd('i', 7)} * (${day} - expired))::int END) END,
           (${FIRST_MANAGER} + (i - 1) % ${managerCount(customers)})::text
    FROM (
      SELECT i,
             ${day} - 16 * 365 - ${int('i', 1, 69 * 365)} AS birth_date,
             ${day} - ${int('i', 2, 15 * 365)} AS open_date,
             CASE WHEN ${rnd('i', 3)} >= 0.03 THEN 1 + ${int('i', 4, 5)} END AS risk_level,
             ${rnd('i', 5)} < 0.08 AS marketing_opt_out,
             (${day} - INTERVAL '1 year')::date AS expired
      FROM generate_series(1, ${customers}) i) t`,

    `INSERT INTO product (product_id, product_class, product_name, risk_level, term_days, min_amount, on_sale)
    VALUES ${PRODUCTS.map((p) => `(${p.id}, '${p.productClass}', '${p.name}', ${p.riskLevel}, ${p.termDays}, ${p.minAmount}, ${p.onSale})`).join(', ')}`,

    // 到期日在基准日前 30 天到后 719 天之间。
    // 理财和基金只从不超过客户等级的里挑。没有风险等级的客户没有做过测评，买不了，算 0 级，只有不分级的可以挑；一款都挑不到的，这一条就没有
    `INSERT INTO holding (holding_id, customer_id, product_id, amount, maturity_date)
    SELECT (c.customer_id - 1) * ${slots.length} + s.slot,
           c.customer_id,
           p.products[1 + floor(${rnd(holdingKey, 11)} * cardinality(p.products))::int],
           round((s.lo + power(${rnd(holdingKey, 12)}, s.skew) * (s.hi - s.lo))::numeric, 2),
           CASE WHEN s.matures THEN ${day} - 30 + ${int(holdingKey, 13, 750)} END
    FROM customer c
    CROSS JOIN (VALUES ${slotRows.join(', ')}) AS s (slot, product_class, probability, lo, hi, skew, matures)
    JOIN (
      SELECT product_class, level, array_agg(product_id ORDER BY product_id) AS products
      FROM product CROSS JOIN generate_series(0, 5) level
      WHERE coalesce(risk_level, 0) <= level
      GROUP BY product_class, level) p ON p.product_class = s.product_class AND p.level = coalesce(c.risk_level, 0)
    WHERE ${rnd(holdingKey, 10)} < s.probability`,

    // 近 180 天的触达，偏向最近；电话、短信、手机银行 2:2:1。电话都算接通
    `INSERT INTO contact (contact_id, customer_id, channel, contact_date)
    SELECT (customer_id - 1) * 6 + n, customer_id, channel, contact_date
    FROM (
      SELECT c.customer_id, c.open_date, n,
             (ARRAY['phone', 'phone', 'sms', 'sms', 'app'])[1 + ${int(txnKey, 22, 5)}] AS channel,
             ${day} - ${int(txnKey, 23, 180, 1.5)} AS contact_date
      FROM customer c CROSS JOIN generate_series(1, 6) n
      WHERE ${rnd(txnKey, 21)} < 0.5
    ) t
    WHERE contact_date >= open_date`,

    // 代发工资：22 到 60 岁客户的 30%，每 30 天一笔，共 7 笔；其中 15% 已经停发 90 天以上
    txn('payroll', 1, `
      SELECT c.customer_id, c.open_date, n,
             ${day} - ${int('c.customer_id', 31, 30)} - 30 * (n - 1) AS txn_date,
             4000 + 40000 * power(${rnd('c.customer_id', 33)}, 3) AS amount
      FROM customer c CROSS JOIN generate_series(1, 7) n
      WHERE ${rnd('c.customer_id', 30)} < 0.3
        AND c.birth_date BETWEEN ${day} - 60 * 365 AND ${day} - 22 * 365
        AND (n > 3 OR ${rnd('c.customer_id', 32)} >= 0.15)`),

    // 信用卡消费：持卡客户的 75% 近 120 天有 1 到 16 笔，其余只有 100 天以前的 1 到 3 笔
    txn('card_spend', 8, `
      SELECT c.customer_id, c.open_date, n,
             CASE WHEN ${rnd('c.customer_id', 40)} < 0.25
                  THEN ${day} - 100 - ${int(txnKey, 42, 200)}
                  ELSE ${day} - ${int(txnKey, 42, 120)} END AS txn_date,
             20 + 3000 * power(${rnd(txnKey, 43)}, 3) AS amount
      FROM ${holdersOf('CreditCard')} c CROSS JOIN generate_series(1, 16) n
      WHERE n <= 1 + floor(${rnd('c.customer_id', 41)} * CASE WHEN ${rnd('c.customer_id', 40)} < 0.25 THEN 3 ELSE 16 END)`),

    // 基金申购：持有基金的客户，近一年 0 到 4 笔
    txn('fund_purchase', 24, `
      SELECT c.customer_id, c.open_date, n,
             ${day} - ${int(txnKey, 52, 365)} AS txn_date,
             100 + 50000 * power(${rnd(txnKey, 53)}, 3) AS amount
      FROM ${holdersOf('Fund')} c CROSS JOIN generate_series(1, 4) n
      WHERE ${rnd(txnKey, 51)} < 0.5`),

    // 转账：近一年 0 到 4 笔
    txn('transfer', 28, `
      SELECT c.customer_id, c.open_date, n,
             ${day} - ${int(txnKey, 62, 365)} AS txn_date,
             10 + 50000 * power(${rnd(txnKey, 63)}, 4) AS amount
      FROM customer c CROSS JOIN generate_series(1, 4) n
      WHERE ${rnd(txnKey, 61)} < 0.5`),

    // 前 6 个整月的月日均资产：信用卡以外的持有金额合计，每月上下浮动 30%
    `INSERT INTO asset_monthly (customer_id, month, avg_aum)
    SELECT c.customer_id, m.month,
           round((coalesce(a.total, 0) * (0.7 + 0.6 * ${rnd('c.customer_id * 10 + m.ago', 70)}))::numeric, 2)
    FROM customer c
    CROSS JOIN (VALUES ${months.join(', ')}) AS m (ago, month)
    LEFT JOIN (
      SELECT h.customer_id, sum(h.amount) AS total
      FROM holding h JOIN product p USING (product_id)
      WHERE p.product_class <> 'CreditCard'
      GROUP BY h.customer_id) a ON a.customer_id = c.customer_id
    WHERE c.open_date < m.month + INTERVAL '1 month'`,
  ];
}

/** 重建业务表，用 fill 装数据。外键和索引等装完再加。 */
export async function buildTables(client: Client, fill: () => Promise<void>): Promise<void> {
  await client.query(sqlFile('schema.sql'));
  await fill();
  await client.query(sqlFile('constraints.sql'));
}

/**
 * 重建业务表并装入合成数据。整个过程在一个事务里，中途失败时原来的数据还在。
 * 先等正在做的查询、提交、批量和重放都做完，它们都在 app.active_run 上拿着锁；后来的等这里提交。
 * 不等的话，查询拿着客户的锁在等 Ontop，Ontop 等这里换完表，这里又在等那把锁，谁都动不了，数据库也看不出来。
 */
export async function generate(client: Client, options: DatasetOptions): Promise<void> {
  validate(options);
  await client.query('BEGIN');
  try {
    await createAppTables(client); // 旧库的反馈要在重建业务表之前搬完
    await client.query('LOCK TABLE app.active_run IN EXCLUSIVE MODE');
    await buildTables(client, async () => {
      for (const sql of inserts(options)) await client.query(sql);
      await insertGolden(client, goldenCustomers(options.asOf));
    });
    await client.query('TRUNCATE app.batch_run, app.match'); // 圈客结果是从原来的数据算出来的，作废
    await client.query('DELETE FROM app.dataset_info');
    await client.query('INSERT INTO app.dataset_info VALUES ($1, $2, $3, clock_timestamp())', [options.asOf, options.seed, options.customers]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  }
}

/** 这份数据围绕哪一天生成。引擎的基准日默认用它。 */
export async function datasetAsOf(client: Client): Promise<string> {
  return (await client.query<{ as_of: string }>('SELECT as_of FROM app.dataset_info')).rows[0]!.as_of;
}

export type TableSummary = { table: string; rows: number; checksum: string };

/** 各表的行数和内容校验和。校验和是逐行哈希的合计，与行的物理顺序无关。 */
export async function summarize(client: Client): Promise<TableSummary[]> {
  const result: TableSummary[] = [];
  for (const table of TABLES) {
    const { rows } = await client.query<{ rows: number; checksum: string }>(
      `SELECT count(*)::int AS rows, coalesce(sum(hashtextextended(t::text, 0)), 0)::text AS checksum FROM ${table} t`,
    );
    result.push({ table, ...rows[0]! });
  }
  return result;
}
