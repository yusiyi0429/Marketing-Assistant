// 数据质量检查：把 shapes.ttl 的约束按绑定转成对业务表的 SQL，外加一条“产品类名必须在本体里”。
import type { Client } from 'pg';
import { escapeIdentifier, escapeLiteral } from 'pg';
import { columnOf, type TableBinding } from '../semantic/bindings.ts';
import type { Constraint } from '../semantic/constraints.ts';
import type { Vocabulary } from '../semantic/vocabulary.ts';

export type CheckResult = {
  /** 例如 Customer.riskLevel:null */
  check: string;
  table: string;
  column: string;
  /** info 只用于可空列的空值比例：为空是允许的，但要看得见。 */
  status: 'pass' | 'fail' | 'info';
  total: number;
  bad: number;
  /** 不合格的取值和条数，最多 5 种。 */
  detail: string | null;
};

type Check = { name: string; table: string; column: string; badWhen: string; allowed?: boolean; sample?: boolean };

const noneOf = (column: string, values: string[]) => `${column} <> ALL (ARRAY[${values.map(escapeLiteral).join(', ')}])`;

function plan(bindings: TableBinding[], constraints: Constraint[], vocabulary: Vocabulary): Check[] {
  const checks: Check[] = [];
  for (const c of constraints) {
    const name = `${c.class}.${c.property}`;
    const binding = bindings.find((b) => b.class === c.class);
    const raw = binding && columnOf(binding, c.property);
    // 约束写了却查不了，比不写更糟：会让人以为查过了
    if (!binding || !raw) throw new Error(`shapes.ttl 约束了 ${name}，但 mapping.ttl 里没有它的绑定`);
    const column = escapeIdentifier(raw);
    const base = { table: binding.table, column: raw };
    checks.push({ ...base, name: `${name}:null`, badWhen: `${column} IS NULL`, allowed: !c.required });
    if (c.oneOf) checks.push({ ...base, name: `${name}:enum`, badWhen: noneOf(column, c.oneOf), sample: true });
    const bounds = [c.min === null ? null : `${column} < ${c.min}`, c.max === null ? null : `${column} > ${c.max}`].filter((b) => b !== null);
    if (bounds.length > 0) checks.push({ ...base, name: `${name}:range`, badWhen: bounds.join(' OR '), sample: true });
  }
  for (const b of bindings) {
    if (b.classColumn === null) continue;
    // 取值要落在这张表的类的下级里。不在里面的，经 Ontop 按类查时会悄悄漏掉
    const names = vocabulary.classes.get(b.class)!.descendants.filter((n) => n !== b.class);
    const column = escapeIdentifier(b.classColumn);
    checks.push({
      name: `${b.class}:class_name`, table: b.table, column: b.classColumn,
      badWhen: `${column} IS NULL OR ${noneOf(column, names)}`, sample: true,
    });
  }
  return checks;
}

export async function checkQuality(
  client: Client, bindings: TableBinding[], constraints: Constraint[], vocabulary: Vocabulary,
): Promise<CheckResult[]> {
  const checks = plan(bindings, constraints, vocabulary);
  const results: CheckResult[] = [];
  for (const table of new Set(checks.map((c) => c.table))) {
    // 一张表只扫一遍，每项检查占一列
    const own = checks.filter((c) => c.table === table);
    const counts = own.map((c, i) => `(count(*) FILTER (WHERE ${c.badWhen}))::int AS c${i}`);
    const from = escapeIdentifier(table);
    const { rows } = await client.query<Record<string, number>>(`SELECT count(*)::int AS total, ${counts.join(', ')} FROM ${from}`);
    const row = rows[0]!;
    for (const [i, c] of own.entries()) {
      const bad = row[`c${i}`]!;
      let detail: string | null = null;
      if (bad > 0 && c.sample) {
        const { rows: samples } = await client.query<{ value: string | null; n: number }>(
          `SELECT ${escapeIdentifier(c.column)}::text AS value, count(*)::int AS n FROM ${from} WHERE ${c.badWhen} GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 5`,
        );
        detail = samples.map((s) => `${s.value ?? '(空)'} × ${s.n}`).join('，');
      }
      results.push({
        check: c.name, table, column: c.column, total: row.total!, bad, detail,
        status: c.allowed ? 'info' : bad > 0 ? 'fail' : 'pass',
      });
    }
  }
  return results;
}

/** 写进 app.dq_result。同一次运行的各行 run_at 相同。 */
export async function saveResults(client: Client, results: CheckResult[]): Promise<void> {
  await client.query(
    `INSERT INTO app.dq_result (run_at, check_name, table_name, column_name, status, total_rows, bad_rows, detail)
     SELECT now(), r.check, r.table, r.column, r.status, r.total, r.bad, r.detail
     FROM jsonb_to_recordset($1::jsonb) AS r ("check" text, "table" text, "column" text, status text, total bigint, bad bigint, detail text)`,
    [JSON.stringify(results)],
  );
}
