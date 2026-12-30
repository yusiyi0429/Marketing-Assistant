// 推荐当时的业务数据。动作会改业务数据，重放之前要倒回去，见实施计划第 14 节。
import { escapeIdentifier, escapeLiteral, type Client } from 'pg';
import type { Edit } from '../actions/submit.ts';
import { columnOf } from '../semantic/bindings.ts';
import type { Semantics } from '../semantic/semantics.ts';
import { buildTables } from '../synth/generate.ts';

/** 一条推荐，和它之后动作在同一位客户身上改过什么，先改的在前。 */
export type Moment = { id: number; customer: string; later: Edit[] };

/** 这张表里，推荐之后新增了哪几行，改过的列原来是什么。 */
function undo(later: Edit[], table: string): { added: string[]; before: Record<string, unknown> } {
  const edits = later.filter((e) => e.table === table);
  const originals = edits.filter((e) => !e.created).flatMap((e) => Object.values(e.set).map(({ column, from }) => [column, from] as const));
  return {
    added: edits.filter((e) => e.created).map((e) => e.id),
    // 改过几次的，后写的盖住先写的，所以倒过来，留下最早那次改之前的
    before: Object.fromEntries(originals.reverse()),
  };
}

/**
 * 把这些推荐用到的数据抄进空库 target。每条推荐各抄一份客户，客户号换成推荐编号：同一位客户的两条推荐之间数据可能改过，要各算各的。
 * 只抄这个发布有绑定的表。client 要在一个快照里，几张表和动作的记录才对得上。
 */
export async function copyPast(client: Client, target: Client, moments: Moment[], { bindings, vocabulary }: Pick<Semantics, 'bindings' | 'vocabulary'>): Promise<void> {
  await buildTables(target, async () => {
    for (const binding of bindings) {
      const { class: cls, table, key } = binding;
      const link = [...vocabulary.properties.values()].find((p) => p.domain === cls && p.range === 'Customer' && columnOf(binding, p.name) !== null);
      const owner = cls === 'Customer' ? key : link ? columnOf(binding, link.name) : null;
      const from = escapeIdentifier(table);
      // 每份各有各的行号，不然同一行抄两份会撞上主键
      const numbered = key !== null && key !== owner ? `, ${escapeLiteral(key)}, row_number() OVER ()` : '';
      const { rows } = owner === null
        ? await client.query<{ copied: string | null }>(`SELECT jsonb_agg(t)::text AS copied FROM ${from} t`) // 产品这类不属于哪位客户的，整张抄
        : await client.query<{ copied: string | null }>(
          `SELECT jsonb_agg(row)::text AS copied FROM (
             SELECT to_jsonb(t) || m.before || jsonb_build_object(${escapeLiteral(owner)}, m.id${numbered}) AS row
             FROM jsonb_to_recordset($1) AS m (id bigint, customer bigint, added text[], before jsonb)
             JOIN ${from} t ON t.${escapeIdentifier(owner)} = m.customer${key === null ? '' : ` AND t.${escapeIdentifier(key)}::text <> ALL (m.added)`}) copies`,
          [JSON.stringify(moments.map(({ id, customer, later }) => ({ id, customer, ...undo(later, table) })))]);
      await target.query(`INSERT INTO ${from} SELECT * FROM jsonb_populate_recordset(NULL::${from}, $1)`, [rows[0]!.copied ?? '[]']);
    }
  });
}
