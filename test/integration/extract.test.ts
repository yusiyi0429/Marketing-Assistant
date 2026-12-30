// 从表结构抽候选：换一个行业的几张表，看规则是不是只认得银行这几张。用自己的临时库，不碰引擎。
// 自由文本是重点：随手写的话，几种、重复多少遍，都不能出现在结果里。
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { TableCandidate } from '../../src/extract/candidate.ts';
import { extractTables } from '../../src/extract/tables.ts';
import { emptyDatabase } from '../../src/synth/temporary.ts';

const AS_OF = '2026-06-15';
/** 重复很多遍的随手话，中文的、英文整句的，和只写了几遍的一个英文词。 */
const REMARKS = ['家属说晚上再来', '忘带医保卡', 'patient asked for a window seat', 'call back after 5pm'];
const WHISPER = 'allergic';

let db: Client;
let drop: () => Promise<void>;
let candidates: TableCandidate[];
let skipped: { table: string; column: string; reason: string }[];

beforeAll(async () => {
  ({ db, drop } = await emptyDatabase('extract_test'));
  await db.query(`
    CREATE TABLE customer (customer_id bigint PRIMARY KEY, birth_day date NOT NULL, vip boolean, blood_type text);
    CREATE TABLE doctor (doctor_id int PRIMARY KEY, room varchar(8), fee numeric(8, 2) NOT NULL, rating real, photo bytea, badge uuid);
    -- 两个外键都指向客户；due 到期在将来；tag 是一个英文词，但是没有几行
    CREATE TABLE visit (
      visit_id bigint PRIMARY KEY, patient_id bigint NOT NULL REFERENCES customer, payer_id bigint REFERENCES customer, doctor_id int NOT NULL REFERENCES doctor,
      fee numeric NOT NULL, seen_on date NOT NULL, due_on date, billed_month date NOT NULL, channel text NOT NULL, remark text, tag text, made_at timestamptz NOT NULL
    );
    -- 几列一起当主键；表名和列名都是保留字
    CREATE TABLE "order" (customer_id bigint REFERENCES customer, "select" date, "group" char(6), qty int NOT NULL, PRIMARY KEY (customer_id, "select"));
    -- 一位客户一条，主键就是外键
    CREATE TABLE profile (customer_id bigint PRIMARY KEY REFERENCES customer, nickname text);
    CREATE TABLE empty_shelf (shelf_id int PRIMARY KEY, kind text, opened date, shelf_type text);
    CREATE TABLE log (at date NOT NULL, kind_type text) PARTITION BY RANGE (at);
    CREATE TABLE log_2026 PARTITION OF log FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');
    CREATE SCHEMA hidden;
    CREATE TABLE hidden.secret (secret_id int PRIMARY KEY, word text);
    CREATE VIEW report AS SELECT customer_id FROM customer;

    INSERT INTO customer SELECT n, DATE '1960-01-01' + n * 90, CASE WHEN n % 3 = 0 THEN NULL ELSE n % 2 = 0 END, (ARRAY['A','B','AB','O'])[n % 4 + 1] FROM generate_series(1, 120) n;
    INSERT INTO doctor SELECT n, 'R' || n, 50 + n, 4.5, NULL, NULL FROM generate_series(1, 12) n;
    INSERT INTO visit SELECT n, n % 120 + 1, NULLIF(n % 5, 0), n % 12 + 1, n * 1.5,
        -- 大多数在过去，动作又写进去一条基准日之后的
        CASE WHEN n = 200 THEN DATE '${AS_OF}' + 3 ELSE DATE '${AS_OF}' - n END,
        -- 大多数在将来，也有几条早过了；还有空的
        CASE WHEN n % 10 = 0 THEN NULL WHEN n % 10 = 1 THEN DATE '${AS_OF}' - 400 ELSE DATE '${AS_OF}' + n END,
        (date_trunc('month', DATE '${AS_OF}') - make_interval(months => n % 4))::date,
        (ARRAY['walk-in','phone','web_form'])[n % 3 + 1], (ARRAY['${REMARKS.join("','")}'])[n % 4 + 1], CASE WHEN n <= 4 THEN '${WHISPER}' END, now()
      FROM generate_series(1, 200) n;
    INSERT INTO "order" SELECT n, DATE '${AS_OF}' - n, 'g' || n % 3, 1 FROM generate_series(1, 90) n;
    INSERT INTO profile SELECT n, 'nick' || n FROM generate_series(1, 30) n;
    INSERT INTO log SELECT DATE '${AS_OF}' - n, 'Login' FROM generate_series(1, 5) n;`);
  ({ candidates, skipped } = await extractTables(db, AS_OF));
});
afterAll(() => drop());

const at = <K extends TableCandidate['kind']>(kind: K, table: string, column?: string) => {
  const found = candidates.filter((c): c is Extract<TableCandidate, { kind: K }> => c.kind === kind && c.table === table && (c.kind === 'class' || (c as { column: string }).column === column));
  if (found.length !== 1) throw new Error(`${kind} ${table}.${column} 有 ${found.length} 条`);
  return found[0]!;
};
const valuesOf = (table: string, column: string) => at('property', table, column).values;
const byOf = (table: string, column: string) => at('derived', table, column).by;

test('每一列都有交代：要么抽成候选，要么说明为什么没有抽', async () => {
  const { rows } = await db.query<{ at: string }>(`SELECT table_name || '.' || column_name AS at FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name <> 'log_2026' ORDER BY 1`);
  // 反方向和换算是同一列上另外加的，不重复数
  const covered = [...candidates.flatMap((c) => (c.kind === 'property' || c.kind === 'relation' ? [`${c.table}.${c.column}`] : [])), ...skipped.map((s) => `${s.table}.${s.column}`)];
  expect(covered.sort()).toEqual(rows.map((r) => r.at).sort());
});

test('只看 public 里的表，视图、分区、别的 schema 都不算；条数和空的个数是数出来的', () => {
  expect(candidates.filter((c) => c.kind === 'class').map((c) => [c.table, c.name, c.data.count])).toEqual([
    ['customer', 'Customer', 120], ['doctor', 'Doctor', 12], ['empty_shelf', 'EmptyShelf', 0], ['log', 'Log', 5], ['order', 'Order', 90], ['profile', 'Profile', 30], ['visit', 'Visit', 200],
  ]);
  expect(at('property', 'visit', 'due_on').data).toEqual({ count: 200, unit: '行', empty: 20, distinct: 161 }); // 160 个将来的，过了的是同一天
  expect(at('property', 'customer', 'vip').data).toEqual({ count: 120, unit: '行', empty: 40, distinct: 2 });
});

test('不抽的列，说得出原因', () => {
  expect(Object.fromEntries(skipped.map((s) => [`${s.table}.${s.column}`, s.reason]))).toEqual({
    'customer.customer_id': '主键，用来拼 IRI', 'doctor.doctor_id': '主键，用来拼 IRI', 'visit.visit_id': '主键，用来拼 IRI', 'empty_shelf.shelf_id': '主键，用来拼 IRI',
    'doctor.photo': '不认识的类型 bytea', 'customer.blood_type': '取值是下级类', 'log.kind_type': '取值是下级类', 'report.customer_id': '在视图里，是从别的表算出来的',
  });
});

describe('关系和名字', () => {
  test('外键是关系；指向客户的，再给一个从客户出发的', () => {
    expect(candidates.filter((c) => c.kind === 'relation').map((c) => [c.table, c.column, c.of, c.to])).toEqual([
      ['order', 'customer_id', 'Order', 'Customer'], ['profile', 'customer_id', 'Profile', 'Customer'],
      ['visit', 'patient_id', 'Visit', 'Customer'], ['visit', 'payer_id', 'Visit', 'Customer'], ['visit', 'doctor_id', 'Visit', 'Doctor'],
    ]);
    // 一张表两个外键指向客户，名字里带上是哪一个
    expect(candidates.filter((c) => c.kind === 'inverse').map((c) => [c.name, c.relation, c.to])).toEqual([
      ['hasOrder', 'orderCustomer', 'Order'], ['hasProfile', 'profileCustomer', 'Profile'], ['hasVisitByPatient', 'visitPatient', 'Visit'], ['hasVisitByPayer', 'visitPayer', 'Visit'],
    ]);
  });

  test('几列一起当主键的，照普通的列抽', () => {
    expect(at('property', 'order', 'select')).toMatchObject({ name: 'select', type: 'xsd:date', required: true });
    expect(at('property', 'order', 'group')).toMatchObject({ type: 'xsd:string', required: false });
  });

  test('两张表都有的列名，前面带上表名；全部名字不重', () => {
    expect([at('property', 'visit', 'fee').name, at('property', 'doctor', 'fee').name]).toEqual(['visitFee', 'doctorFee']);
    expect(at('property', 'doctor', 'room').name).toBe('room');
    expect(new Set(candidates.map((c) => c.name)).size).toBe(candidates.length);
    expect(new Set(candidates.map((c) => c.id)).size).toBe(candidates.length);
  });

  test('类型和必填照库里的', () => {
    const typed = (table: string, column: string) => { const { type, required } = at('property', table, column); return [type, required]; };
    expect(typed('doctor', 'fee')).toEqual(['xsd:decimal', true]);
    expect(typed('doctor', 'rating')).toEqual(['xsd:decimal', false]);
    expect(typed('doctor', 'badge')).toEqual(['xsd:string', false]);
    expect(typed('order', 'qty')).toEqual(['xsd:integer', true]);
    expect(typed('customer', 'vip')).toEqual(['xsd:boolean', false]);
    expect(typed('visit', 'made_at')).toEqual(['xsd:dateTime', true]);
  });

  test('写明是分类的列，每个取值是一个下级类；还没有数据的，先当普通的属性', () => {
    expect(candidates.filter((c) => c.kind === 'subclass').map((c) => [c.code, c.parent, c.data.count]).sort()).toEqual([['A', 'Customer', 30], ['AB', 'Customer', 30], ['B', 'Customer', 30], ['Login', 'Log', 5], ['O', 'Customer', 30]]);
    expect(at('property', 'empty_shelf', 'shelf_type').values).toEqual({ withheld: '没有数据，看不到取值' });
  });
});

describe('日期换算', () => {
  test.each<[string, string, string, string]>([
    ['列名里有 birth，满几年', 'customer', 'birth_day', 'yearsSince'],
    ['大多数在过去，过了几天；有一条在基准日之后也不变', 'visit', 'seen_on', 'daysSince'],
    ['大多数在将来，还有几天；有几条早过了也不变', 'visit', 'due_on', 'daysUntil'],
    ['都是每月 1 日，隔几个月', 'visit', 'billed_month', 'monthsSince'],
    ['还没有数据，先给默认的', 'empty_shelf', 'opened', 'daysSince'],
  ])('%s', (_what, table, column, by) => {
    expect(byOf(table, column)).toBe(by);
  });

  test('为什么这样换算，写得出依据', () => {
    expect(at('derived', 'visit', 'due_on').basis).toBe('180 个日期里有 160 个在基准日之后，过了一半');
    expect(at('derived', 'visit', 'seen_on').basis).toBe('200 个日期里有 1 个在基准日之后，没有过半');
    expect(at('derived', 'empty_shelf', 'opened').basis).toBe('没有数据，先给默认的这一种');
  });
});

describe('取值', () => {
  test('固定的几种编码列得出来，多的在前', () => {
    expect(valuesOf('visit', 'channel')).toEqual({ listed: [{ code: 'phone', rows: 67 }, { code: 'web_form', rows: 67 }, { code: 'walk-in', rows: 66 }] });
    expect(valuesOf('order', 'group')).toEqual({ listed: ['g0', 'g1', 'g2'].map((code) => ({ code, rows: 30 })) }); // char(6) 后面补的空格不算
  });

  test.each<[string, string, string, string]>([
    ['随手写的话，只有几种、每种重复很多遍，也不列', 'visit', 'remark', '4 种取值里有 4 种不像编码，可能是随手写的文字'],
    ['像编码，但是没有几行，不列', 'visit', 'tag', '平均一种取值不到 10 行，看不出是固定的几种'],
    ['种类太多，不列', 'doctor', 'room', '有 12 种取值，超过 10 种'],
    ['没有数据', 'empty_shelf', 'kind', '没有数据，看不到取值'],
  ])('%s', (_what, table, column, withheld) => {
    expect(valuesOf(table, column)).toEqual({ withheld });
  });

  test('没有列出来的取值，结果里哪里都找不到', async () => {
    const json = JSON.stringify({ candidates, skipped });
    const { rows } = await db.query<{ text: string }>(`SELECT DISTINCT unnest(ARRAY[remark, tag]) AS text FROM visit UNION SELECT room FROM doctor UNION SELECT nickname FROM profile UNION SELECT word FROM hidden.secret`);
    const texts = rows.flatMap((r) => (r.text === null ? [] : [r.text]));
    expect(texts).toEqual(expect.arrayContaining([...REMARKS, WHISPER, 'R1', 'nick1']));
    // 原因里有的是个数，一个字母加一个数的房间号不会碰巧在里面
    for (const text of texts) expect(json.includes(text), text).toBe(false);
    // 日期的原始值也不给
    expect(json).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  test('同一个库抽两遍，一个字不差', async () => {
    expect(await extractTables(db, AS_OF)).toEqual({ candidates, skipped });
  });
});
