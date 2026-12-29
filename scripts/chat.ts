// 在命令行里模拟一通来电：先列推荐，再出开场话术，然后一行一个问题。会话和消息照样存进库。
// 用法：pnpm chat <客户号>，也可以从管道进问题：echo '为什么没有推荐财富体检？' | pnpm chat <客户号>
import { createInterface } from 'node:readline';
import { assistant } from '../src/agents/assistant.ts';
import { FIXED_REASONS, type Reply } from '../src/api.ts';
import { openPool } from '../src/db/client.ts';
import { recordCall } from '../src/llm/calls.ts';
import { deepseek } from '../src/llm/client.ts';
import { Rejected } from '../src/rejected.ts';
import { openSession } from '../src/session.ts';
import { toolbox } from '../src/tools/tools.ts';

function print({ text, fixed, tools, ms }: Reply): void {
  const used = tools.length === 0 ? '没有查' : `查了 ${tools.map((t) => `${t.name} ${JSON.stringify(t.args)}`).join('，')}`;
  console.log(`\n${text}\n  [${fixed === null ? '模型写的' : `固定话术：${FIXED_REASONS[fixed]}`}；${used}；${ms} 毫秒]\n`);
}

const [customerId] = process.argv.slice(2);
const pool = openPool();
try {
  if (customerId === undefined) throw new Rejected(400, '用法：pnpm chat <客户号>');
  const tools = toolbox(pool);
  const { open, ask } = assistant(pool, tools, deepseek(recordCall(pool)));
  const session = await openSession(pool, customerId);
  const { recommendation_id: id, items, suppressed, as_of: asOf, release } = await tools.call(session, 'recommend', {});
  console.log(`会话 ${session.id}，推荐 ${id}，发布 ${release}，基准日 ${asOf}`);
  for (const item of items) console.log(`${item.rank}. ${item.label}：${item.conditions.map((c) => c.shown ?? '没有数据').join('，')}`);
  for (const s of suppressed) console.log(`适合但不推：${s.label}，${s.reason === 'top_n' ? '名额满了' : `和${s.by}一次只推一个`}`);
  print(await open(session));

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
      print(await ask(session, line.trim()));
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
