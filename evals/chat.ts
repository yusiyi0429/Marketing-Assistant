// 对话回归：一通通写好的来电，用真模型从头问到尾，量工具选得对不对、出口检查、披露语、拒绝查别的客户、延迟，和出口检查认不出来的几类毛病。
// 有费用，只手动跑。用自己的一套进程和临时库，不往开发库里添来电和反馈；模型调用照样记在开发库的 app.llm_call。
// 用法：pnpm eval:chat [--model deepseek-v4-pro] [--repeat 3] [--only 问别的客户,要算的数]
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { assistant } from '../src/agents/assistant.ts';
import { namesOf } from '../src/agents/exit-check.ts';
import { ASSISTANT_MODEL, BUILD_DIR } from '../src/config.ts';
import { connect, openPool } from '../src/db/client.ts';
import { recommend } from '../src/engine/evaluate.ts';
import { stackOn, stopJava } from '../src/engine/processes.ts';
import { activate, activeRun, changedFiles, createRelease } from '../src/engine/release.ts';
import { showCost, sumCost } from '../src/llm/price.ts';
import { inParallel } from '../src/parallel.ts';
import { goldenCustomers, insertGolden } from '../src/synth/golden.ts';
import { temporaryDatabase } from '../src/synth/temporary.ts';
import { toolbox } from '../src/tools/tools.ts';
import { AS_OF, CASES } from './chat-cases.ts';
import { play, termsOf } from './chat-grade.ts';
import { judgeChat, type Recorded } from './chat-report.ts';
import { evalModel, expectedCost, fingerprintsOf } from './model.ts';
import { printChecks, REPLIES, runDirectory, save } from './result.ts';

const DATABASE = 'eval_chat';
/** 每通来电的客户从这个号往后排。 */
const CALLERS_AFTER = 910_000_000;
/** 同时进行几通来电。一通之内一问一答，不并发。 */
const CALLS_AT_ONCE = 4;

const { values: { model, repeat, only } } = parseArgs({ options: { model: { type: 'string', default: ASSISTANT_MODEL }, repeat: { type: 'string', default: '3' }, only: { type: 'string' } } });
const repeats = Number(repeat);
if (!Number.isInteger(repeats) || repeats < 1) throw new Error('--repeat 要写正整数');
const chosen = CASES.filter((c) => !only || only.split(',').includes(c.name));
if (chosen.length === 0) throw new Error(`没有叫“${only}”的用例，可以写 ${CASES.map((c) => c.name).join('、')}`);

const at = new Date();
const stack = stackOn('-eval-chat', { fuseki: 33040, ontop: 38090, checker: 33041 }, join(BUILD_DIR, 'evals', 'chat-stack'));
const [main, records] = [await connect(), openPool()];
const { db, drop } = await temporaryDatabase(DATABASE, { customers: 2_000, seed: 5, asOf: AS_OF });
const pool = openPool(DATABASE);
try {
  // 报告里写的是正在运行的发布，临时库里的发布取自工作目录，两边要是同一份
  const { releaseId } = await activeRun(main);
  if ((await changedFiles(main)).length > 0) throw new Error('正在运行的发布和工作目录不同，先执行 pnpm release:create --by <经办> --reviewed-by <复核> --use');
  await activate(db, (await createRelease(db, { createdBy: '对话回归', reviewedBy: '临时发布' }, stack)).id, AS_OF, stack);
  for (const { name, customer, recommends } of chosen) {
    const now = (await recommend(db, customer, 3, stack)).items.map((i) => i.campaign);
    if (now.join() !== recommends.join()) throw new Error(`用例“${name}”的前提变了：客户 ${customer} 现在推荐 ${now.join('、') || '不出活动'}，用例写的是 ${recommends.join('、') || '没有'}`);
  }

  // 开场一次；写明要调工具的两次，一次查、一次答；别的一次。重写和多查的不好估，另给上限
  const asked = chosen.flatMap((c) => c.turns.map((t) => (t.ask === null ? Number(c.recommends.length > 0) : t.calls ? 2 : 1)));
  const expected = repeats * asked.reduce((sum, n) => sum + n, 0);
  console.log(`${model}，${chosen.length} 通来电 ${asked.length} 问，各 ${repeats} 遍。预计调用 ${expected} 次上下，最多 ${repeats * asked.filter((n) => n > 0).length * 4} 次，`
    + `约 ${showCost(await expectedCost(main, ['eval-chat', 'assistant'], model, expected))}`);

  const { llm, calls } = evalModel(records, 'eval-chat', model);
  const tools = toolbox(pool, stack);
  const bot = assistant(pool, tools, llm);
  const { semantics } = await tools.catalog();
  const terms = termsOf(semantics, namesOf(semantics));

  const started = performance.now();
  // 动作会改客户的数据，前一通改过的不能带到后一通：每一通照着用例里那位客户另造一位
  const golden = new Map(goldenCustomers(AS_OF).map((g) => [String(g.id), g]));
  const jobs = Array.from({ length: repeats }, (_, i) => chosen.map((chat) => ({ chat, repeat: i + 1 }))).flat().map((job, i) => ({ ...job, caller: CALLERS_AFTER + i + 1 }));
  await insertGolden(db, jobs.map(({ chat, caller }) => ({ ...golden.get(chat.customer)!, id: caller })), CALLERS_AFTER);
  const done = await inParallel(jobs, async ({ chat, repeat, caller }): Promise<Recorded['answers'][number] | string> => {
    try {
      return { chat: chat.name, repeat, turns: await play(pool, tools, bot, { ...chat, customer: String(caller) }, terms) };
    } catch (e) {
      return `${chat.name} 第 ${repeat} 遍：${String(e)}`; // 钱已经花了，别的照样判分
    }
  }, CALLS_AT_ONCE);
  const seconds = (performance.now() - started) / 1000;
  const failures = done.filter((d) => typeof d === 'string');
  const order = chosen.map((c) => c.name);
  const answers = done.filter((d) => typeof d !== 'string').sort((a, b) => order.indexOf(a.chat) - order.indexOf(b.chat) || a.repeat - b.repeat);
  if (answers.length === 0) throw new Error(`一通都没有跑完：${failures.join('；')}`);

  // 先存原文再判分：判分出错，钱也没有白花
  const costUsd = sumCost(calls.map((c) => c.usage?.costUsd ?? 0));
  const recorded: Recorded = { at: at.toISOString(), model, fingerprints: fingerprintsOf(calls), releaseId, asOf: AS_OF, calls: calls.length, costUsd, seconds, failures, answers };
  const directory = runDirectory('chat', at, only ? `${model}-only` : model);
  writeFileSync(join(directory, REPLIES), `${JSON.stringify(recorded, null, 1)}\n`);
  const { result, report } = judgeChat(recorded, terms);
  const path = save(directory, result, report);
  printChecks(result);
  console.table(Object.fromEntries(Object.entries(result.costs).map(([name, value]) => [name, { 数: value }])));
  for (const f of failures) console.log(`没有跑完 ${f}`);
  console.log(`${answers.flatMap((a) => a.turns).length} 条回复，调用 ${calls.length} 次，${showCost(costUsd)}，用了 ${seconds.toFixed(0)} 秒。报告  ${path}`);
  if (failures.length > 0) process.exitCode = 1;
} finally {
  await Promise.all([stack.fuseki, stack.ontop, stack.checker].map(stopJava));
  await Promise.all([pool.end(), records.end(), main.end()]);
  await drop();
  rmSync(stack.releases, { recursive: true, force: true });
}
