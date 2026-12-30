// 在命令行里模拟一通来电：先列推荐，再出开场话术，然后一行一个问题。助手提议了动作的，打“确认”就提交。会话、消息、动作照样存进库。
// 用法：pnpm chat <客户号> [工号，不写是 1001]，也可以从管道进问题：echo '为什么没有推荐财富体检？' | pnpm chat <客户号>
import { createInterface } from 'node:readline';
import { assistant } from '../src/agents/assistant.ts';
import { heldBy } from '../src/agents/fixed-reply.ts';
import { FIXED_REASONS, type Reply } from '../src/api.ts';
import { openPool } from '../src/db/client.ts';
import { recordCall } from '../src/llm/calls.ts';
import { deepseek } from '../src/llm/client.ts';
import { Rejected } from '../src/rejected.ts';
import { openSession } from '../src/session.ts';
import { toolbox } from '../src/tools/tools.ts';

function print({ text, fixed, tools, proposals, ms }: Reply): void {
  const used = tools.length === 0 ? '没有查' : `查了 ${tools.map((t) => `${t.name} ${JSON.stringify(t.args)}`).join('，')}`;
  console.log(`\n${text}\n  [${fixed === null ? '模型写的' : `固定话术：${FIXED_REASONS[fixed]}`}；${used}；${ms} 毫秒]`);
  for (const p of proposals) console.log(`  等你确认：${p.label}，${p.fields.map((f) => `${f.label} ${f.value}`).join('，')}`);
  console.log();
}

const [customerId, operatorId = '1001'] = process.argv.slice(2);
const pool = openPool();
try {
  if (customerId === undefined) throw new Rejected(400, '用法：pnpm chat <客户号> [工号]');
  const tools = toolbox(pool);
  const { open, ask } = assistant(pool, tools, deepseek(recordCall(pool)));
  const session = await openSession(pool, customerId, operatorId, { kind: 'inquiry' });
  const { recommendation_id: id, items, suppressed, as_of: asOf, release } = await tools.call(session, 'recommend', {});
  console.log(`会话 ${session.id}，推荐 ${id}，发布 ${release}，基准日 ${asOf}`);
  for (const item of items) console.log(`${item.rank}. ${item.label}：${item.conditions.map((c) => c.shown ?? '没有数据').join('，')}`);
  for (const s of suppressed) console.log(`能联系但不推：${s.label}，${heldBy(s)}`);
  let last = await open(session);
  print(last);

  /** 提交上一条回复里提议的。 */
  async function confirm(): Promise<void> {
    if (last.proposals.length === 0) console.log('上一条回复里没有要确认的');
    for (const { action, label, params } of last.proposals.splice(0)) {
      const done = await tools.submit(session, action, params, last.seq).then((id) => `已提交，记录 ${id}`, (e: unknown) => {
        if (e instanceof Rejected) return `没有提交：${e.message}`;
        throw e;
      });
      console.log(`${label}：${done}`);
    }
  }

  const typed = Boolean(process.stdin.isTTY); // 从管道进来时是 undefined
  const lines = createInterface({ input: process.stdin, output: process.stdout, prompt: '坐席> ', terminal: typed });
  let closed = false;
  lines.once('close', () => { closed = true; });
  lines.once('SIGINT', () => process.exit(130)); // 按 Ctrl+C 马上退出，不等正在答的
  const next = () => { if (typed && !closed) lines.prompt(); };
  next();
  for await (const line of lines) {
    if (line.trim() !== '') {
      if (!typed) console.log(`坐席> ${line}`);
      if (line.trim() === '确认') await confirm();
      else print(last = await ask(session, line.trim()));
    }
    next();
  }
} catch (e) {
  if (!(e instanceof Rejected)) throw e;
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
