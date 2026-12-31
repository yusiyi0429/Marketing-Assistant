// 最近提交的动作：谁、哪位客户、做了什么、数据从什么改成了什么，是不是助手提议的。用法：pnpm action:log [--last 20]
import { parseArgs } from 'node:util';
import { described, type Edit } from '../src/actions/submit.ts';
import type { Proposal } from '../src/api.ts';
import { connect } from '../src/db/client.ts';
import { activeRun } from '../src/engine/release.ts';

const { values } = parseArgs({ options: { last: { type: 'string', default: '20' } } });

type Row = { id: number; at: Date; operator: string; customer: string; action: string; params: Proposal['params']; edits: Edit[]; proposed: boolean };
const shown = (value: unknown) => (value === null ? '空' : String(value));
/** 写的是本体里的名字，对得上 actions/ 里的定义。 */
const changed = ({ class: cls, id, created, set }: Edit) => (created
  ? `新增 ${cls} ${id}`
  : Object.entries(set).map(([property, { from, to }]) => `${cls}.${property} ${shown(from)} → ${shown(to)}`).join('，'));

const client = await connect();
try {
  if (!/^[1-9]\d*$/.test(values.last)) throw new Error('--last 要写正整数');
  const { rows } = await client.query<Row>(
    `SELECT action_id AS id, l.created_at AS at, concat_ws(' ', manager_name, operator_id) AS operator, customer_id AS customer, action, params, edits, reply_seq IS NOT NULL AS proposed
     FROM app.action_log l JOIN app.session USING (session_id) LEFT JOIN manager ON manager_id = operator_id ORDER BY action_id DESC LIMIT $1`, [Number(values.last)]);
  const run = await activeRun(client);
  if (rows.length === 0) console.log('还没有提交过动作');
  else console.table(rows.map((r) => {
    const { label, fields } = described(r, run);
    return {
      编号: r.id, 时间: r.at.toLocaleString('zh-CN'), 客户经理: r.operator, 客户: r.customer, 动作: label,
      填了: fields.map((f) => `${f.label} ${f.value}`).join('，'), 改了: r.edits.map(changed).join('；'), 助手提议: r.proposed ? '是' : '',
    };
  }));
} finally {
  await client.end();
}
