// 从表结构抽候选：表是类，列是属性，外键是关系。只看库，看不到手写的本体，约定见实施计划第 16 节的 M7。
// 取出来的只有条数，和看着像编码的取值。备注这样的自由文本、日期的原始值都留在库里。
import type { Client } from 'pg';
import { assertDate } from '../dates.ts';
import { formatNumber } from '../rules/readback.ts';
import type { Derivation } from '../semantic/vocabulary.ts';
import { pascal, uniqueNames, type Skipped, type TableCandidate, type Values } from './candidate.ts';

type Column = {
  table: string;
  isView: boolean;
  column: string;
  type: string;
  required: boolean;
  /** 单独一列的主键。几列一起当主键的不算，那几列和普通的列一样看。 */
  isKey: boolean;
  /** 单独一列的外键指向哪张表。 */
  target: string | null;
};
/** 一列的统计。strangers 是不像编码的有几种，later 是在基准日之后的有几个，inside 是不在 1 日的有几个。 */
type Stats = { filled: number; distinct: number; strangers: number; later: number; inside: number };

// 分区不另外算，它们的列都在主表上
const COLUMNS = `
  SELECT c.relname AS table, c.relkind = 'v' AS "isView", a.attname AS column, format_type(a.atttypid, NULL) AS type, a.attnotnull AS required,
    EXISTS (SELECT FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'p' AND k.conkey = ARRAY[a.attnum]) AS "isKey",
    (SELECT f.relname FROM pg_constraint k JOIN pg_class f ON f.oid = k.confrelid
     WHERE k.conrelid = c.oid AND k.contype = 'f' AND k.conkey = ARRAY[a.attnum] AND f.relnamespace = c.relnamespace AND NOT f.relispartition
     ORDER BY k.conname LIMIT 1) AS target
  FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v') AND NOT c.relispartition AND a.attnum > 0 AND NOT a.attisdropped
  ORDER BY c.relname, a.attnum`;

const TYPES: Record<string, string> = {
  date: 'xsd:date', 'time without time zone': 'xsd:time', boolean: 'xsd:boolean', smallint: 'xsd:integer', integer: 'xsd:integer', bigint: 'xsd:integer',
  numeric: 'xsd:decimal', real: 'xsd:decimal', 'double precision': 'xsd:decimal',
  text: 'xsd:string', 'character varying': 'xsd:string', character: 'xsd:string', uuid: 'xsd:string',
  'timestamp without time zone': 'xsd:dateTime', 'timestamp with time zone': 'xsd:dateTime',
};
const isText = ({ type }: Column) => TYPES[type] === 'xsd:string' && type !== 'uuid';

/** 编码是字母开头的一小段，中间没有空格和标点。在库里判断，不像的不取出来。 */
const CODE = '^[A-Za-z][A-Za-z0-9_-]{0,39}$';
/** 取值超过几种就不列；平均一种不到几行，看不出是固定的几种，也不列。 */
const MOST_VALUES = 10;
const ROWS_EACH = 10;
/** 列名写明是分类的，取值可以多一些，也不看行数：产品目录这样的表本来就没有几行。 */
const IS_CLASS = /_(class|type)$/i;
const MOST_CLASSES = 50;

/** 指向这张表的外键再给一个反方向，口径都从客户出发。 */
const CUSTOMER = 'customer';

const tableOf = (client: Client, table: string) => `public.${client.escapeIdentifier(table)}`;

/** 一条查询取齐一张表有几行，和各列的统计。 */
async function measure(client: Client, table: string, columns: Column[], asOf: string): Promise<{ total: number; stats: Map<Column, Stats> }> {
  const counts = columns.flatMap((c, i) => {
    const value = client.escapeIdentifier(c.column);
    const isDate = TYPES[c.type] === 'xsd:date';
    return [
      `count(${value}) AS filled_${i}`,
      `count(DISTINCT ${value}) AS distinct_${i}`,
      ...(isText(c) ? [`count(DISTINCT ${value}) FILTER (WHERE ${value}::text !~ '${CODE}') AS strangers_${i}`] : []),
      ...(isDate ? [`count(*) FILTER (WHERE ${value} > DATE '${asOf}') AS later_${i}`, `count(*) FILTER (WHERE extract(day FROM ${value}) <> 1) AS inside_${i}`] : []),
    ];
  });
  const { rows } = await client.query<Record<string, string>>(`SELECT ${['count(*) AS total', ...counts].join(', ')} FROM ${tableOf(client, table)}`);
  const n = (name: string) => Number(rows[0]![name] ?? 0);
  return {
    total: n('total'),
    stats: new Map(columns.map((c, i) => [c, { filled: n(`filled_${i}`), distinct: n(`distinct_${i}`), strangers: n(`strangers_${i}`), later: n(`later_${i}`), inside: n(`inside_${i}`) }])),
  };
}

/** 一列的取值，多的在前。统计之后库里可能又有人写，所以取的时候再筛一遍。 */
async function valuesOf(client: Client, c: Column): Promise<{ code: string; rows: number }[]> {
  const value = `${client.escapeIdentifier(c.column)}::text`;
  const { rows } = await client.query<{ code: string; rows: number }>(
    `SELECT ${value} AS code, count(*)::int AS rows FROM ${tableOf(client, c.table)} WHERE ${value} ~ '${CODE}' GROUP BY 1`,
  );
  return rows.sort((a, b) => b.rows - a.rows || (a.code < b.code ? -1 : 1));
}

/** 取值为什么不能列。原因里只有个数。能列的返回空。 */
function reasonToWithhold({ filled, distinct, strangers }: Stats): string | null {
  if (filled === 0) return '没有数据，看不到取值';
  if (distinct > MOST_VALUES) return `有 ${formatNumber(distinct)} 种取值，超过 ${MOST_VALUES} 种`;
  if (strangers > 0) return `${distinct} 种取值里有 ${strangers} 种不像编码，可能是随手写的文字`;
  if (filled < distinct * ROWS_EACH) return `平均一种取值不到 ${ROWS_EACH} 行，看不出是固定的几种`;
  return null;
}

/** 日期换算成哪一种。看多数，不看最大的一个：动作写进去的日期可以在造数的基准日之后。 */
function derivationOf({ column }: Column, { filled, distinct, later, inside }: Stats): { by: Derivation; basis: string } {
  if (/birth/i.test(column)) return { by: 'yearsSince', basis: '列名里有 birth' };
  if (filled === 0) return { by: 'daysSince', basis: '没有数据，先给默认的这一种' };
  const share = `${formatNumber(filled)} 个日期里有 ${formatNumber(later)} 个在基准日之后`;
  if (later * 2 > filled) return { by: 'daysUntil', basis: `${share}，过了一半` };
  if (inside === 0 && distinct >= 3) return { by: 'monthsSince', basis: `${distinct} 种日期都是 1 日` };
  return { by: 'daysSince', basis: `${share}，没有过半` };
}

/** 还没有起名字的候选。几条之间互相引用时先写 id，名字定了再换。 */
type Draft = { id: string; short: string; long: string; build: (named: { id: string; name: string }, nameOf: (id: string) => string) => TableCandidate };

const camel = (...parts: string[]) => { const name = pascal(...parts); return name.charAt(0).toLowerCase() + name.slice(1); };
const idOf = (kind: TableCandidate['kind'], at: string) => `tables:${kind}:${at}`;

/** asOf 是数据的基准日，用来判断日期在过去还是将来。 */
export async function extractTables(client: Client, asOf: string): Promise<{ candidates: TableCandidate[]; skipped: Skipped[] }> {
  assertDate(asOf);
  const tables = Map.groupBy((await client.query<Column>(COLUMNS)).rows, (c) => c.table);
  const drafts: Draft[] = [];
  const skipped: Skipped[] = [];

  for (const [table, columns] of tables) {
    // 视图里的都在别的表上，它没有主键和外键，抽出来也认不出是什么
    if (columns[0]!.isView) { skipped.push(...columns.map(({ column }) => ({ table, column, reason: '在视图里，是从别的表算出来的' }))); continue; }
    // 主键又是外键的，一条记录对一条，按关系抽，不然看不出它连着谁
    const reasonToSkip = ({ target, isKey, type }: Column) =>
      (target !== null ? null : isKey ? '主键，用来拼 IRI' : type in TYPES ? null : `不认识的类型 ${type}`);
    const { total, stats } = await measure(client, table, columns.filter((c) => reasonToSkip(c) === null), asOf);
    const own = idOf('class', table);
    drafts.push({ id: own, short: pascal(table), long: pascal(table), build: (named) => ({ ...named, source: 'tables', table, kind: 'class', data: { count: total, unit: '行' } }) });

    for (const c of columns) {
      const { column, target } = c;
      const reason = reasonToSkip(c);
      if (reason !== null) { skipped.push({ table, column, reason }); continue; }
      const stat = stats.get(c)!;
      const at = `${table}.${column}`;
      const common = { source: 'tables', table, column, data: { count: total, unit: '行', empty: total - stat.filled, distinct: stat.distinct } } as const;

      if (target !== null) {
        const role = column.replace(/_id$/i, '');
        drafts.push({
          id: idOf('relation', at), short: camel(table, role), long: camel(table, column),
          build: (named, nameOf) => ({ ...named, ...common, kind: 'relation', of: nameOf(own), to: nameOf(idOf('class', target)) }),
        });
        if (target !== CUSTOMER) continue;
        const isOnly = columns.filter((other) => other.target === CUSTOMER).length === 1;
        const byRole = `has${pascal(table)}By${pascal(role)}`;
        drafts.push({
          id: idOf('inverse', at), short: isOnly ? `has${pascal(table)}` : byRole, long: byRole,
          build: (named, nameOf) => ({ ...named, ...common, kind: 'inverse', to: nameOf(own), relation: nameOf(idOf('relation', at)) }),
        });
        continue;
      }

      if (isText(c) && IS_CLASS.test(column) && stat.filled > 0 && stat.distinct <= MOST_CLASSES && stat.strangers === 0) {
        skipped.push({ table, column, reason: '取值是下级类' });
        for (const { code, rows } of await valuesOf(client, c)) {
          drafts.push({
            id: idOf('subclass', `${at}=${code}`), short: pascal(code), long: pascal(table, code),
            build: (named, nameOf) => ({ ...named, ...common, kind: 'subclass', code, parent: nameOf(own), data: { count: rows, unit: '行' } }),
          });
        }
        continue;
      }

      const withheld = reasonToWithhold(stat);
      const values: Values | null = !isText(c) ? null : withheld === null ? { listed: await valuesOf(client, c) } : { withheld };
      const type = TYPES[c.type]!;
      drafts.push({
        id: idOf('property', at), short: camel(column), long: camel(table, column),
        build: (named, nameOf) => ({ ...named, ...common, kind: 'property', of: nameOf(own), type, required: c.required, values }),
      });
      if (type !== 'xsd:date') continue;
      const { by, basis } = derivationOf(c, stat);
      drafts.push({
        id: idOf('derived', at), short: `${by}${pascal(column)}`, long: `${by}${pascal(table, column)}`,
        build: (named, nameOf) => ({ ...named, ...common, kind: 'derived', of: nameOf(own), from: nameOf(idOf('property', at)), by, basis }),
      });
    }
  }

  const names = uniqueNames(drafts);
  const nameById = new Map(drafts.map(({ id }, i) => [id, names[i]!]));
  return { candidates: drafts.map(({ id, build }, i) => build({ id, name: names[i]! }, (other) => nameById.get(other)!)), skipped };
}
