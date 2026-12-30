// 重放推荐：把客户的数据倒回当时，用它自己的发布号和基准日再算一遍，逐条件和记录比。另起一个 Ontop，不碰正在运行的。
// 用法：pnpm recommendation:replay <推荐编号>，或者 --all 重放全部。有不一致时退出码为 1，重放不了的只说明原因
import { parseArgs } from 'node:util';
import type { Condition } from '../src/api.ts';
import { replay, type Replay } from '../src/audit/replay.ts';
import { connect } from '../src/db/client.ts';

const { values, positionals: [id] } = parseArgs({ allowPositionals: true, options: { all: { type: 'boolean', default: false } } });

const STATUS: Record<Condition['status'], string> = { met: '满足', not_met: '不满足', no_data: '缺数据' };
const actual = (c: Condition | undefined) => (c === undefined ? '没有这一条' : `${STATUS[c.status]}${c.shown === null ? '' : `，${c.shown}`}`);
const show = (value: unknown) => (value === undefined ? '没有' : typeof value === 'object' && value !== null ? '有' : String(value ?? '空'));
const count = (replays: Replay[], status: Replay['status']) => replays.filter((r) => r.status === status).length;

function printDifferences(r: Replay): void {
  if (r.status !== 'different') return;
  console.log(`推荐 ${r.id} 有 ${r.differences.length} 处不一致：`);
  for (const d of r.differences) console.log(`  ${d.where}：记录${show(d.recorded)}，重算${show(d.replayed)}`);
}

function printOne(r: Replay): void {
  console.log(`推荐 ${r.id}：${r.at.toLocaleString('zh-CN')}，会话 ${r.session}，客户 ${r.customer}，发布 ${r.release}，基准日 ${r.asOf}`);
  if (r.status === 'impossible') return console.log(`重放不了：${r.reason}`);
  if (r.later.length > 0) console.log(`这之后动作改过这位客户的数据，共 ${r.later.length} 处，重算时倒回去了`);
  for (const item of r.items) {
    console.log(`${item.rank}. ${item.label}（${item.campaign}）`);
    const again = r.replayed.items.find((i) => i.campaign === item.campaign)?.conditions;
    console.table(item.conditions.map((c) => ({ 编号: c.id, 条件: c.text, 记录: actual(c), 重算: actual(again?.find((a) => a.id === c.id)) })));
  }
  if (r.items.length === 0) console.log('没有推荐活动');
  if (r.status === 'same') console.log(`一致：${r.items.length} 个活动、${r.items.flatMap((i) => i.conditions).length} 个条件，${r.suppressed.length} 个适合但没有推的活动，都和记录相同`);
  printDifferences(r);
}

function printAll(replays: Replay[]): void {
  console.table([...Map.groupBy(replays, (r) => `${r.release} ${r.asOf}`).values()].map((group) => ({
    发布: group[0]!.release, 基准日: group[0]!.asOf, 推荐: group.length, 一致: count(group, 'same'), 不一致: count(group, 'different'), 重放不了: count(group, 'impossible'),
    比过的条件: group.flatMap((r) => (r.status === 'impossible' ? [] : r.items.flatMap((i) => i.conditions))).length,
  })));
  replays.forEach(printDifferences);
  const impossible = replays.filter((r) => r.status === 'impossible');
  if (impossible.length > 0) console.log(`重放不了的 ${impossible.length} 条，最近的是推荐 ${impossible.at(-1)!.id}：${impossible.at(-1)!.reason}`);
}

const client = await connect();
try {
  if (values.all === /^\d+$/.test(id ?? '')) throw new Error('用法：pnpm recommendation:replay <推荐编号>，或者 --all 重放全部');
  const replays = await replay(client, values.all ? null : [Number(id)]);
  if (values.all) printAll(replays);
  else printOne(replays[0]!);
  if (count(replays, 'different') > 0) process.exitCode = 1;
} finally {
  await client.end();
}
