// 起草回归：活动文档逐份起草，和参考答案比；另有几份专门写的，把要求藏在注意事项里。真的调用模型，有费用，只手动跑。
// 用法：pnpm eval:draft [--model deepseek-v4-pro] [--only first_card_offer,fund_lecture]
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { draftRule, loadBase, MAX_CALLS, review } from '../src/agents/draft.ts';
import { DRAFT_MODEL } from '../src/config.ts';
import { connect, openPool } from '../src/db/client.ts';
import { activeRun, changedFiles } from '../src/engine/release.ts';
import { showCost, sumCost } from '../src/llm/price.ts';
import { inParallel } from '../src/parallel.ts';
import { jobsOf, loadExams } from './draft-docs.ts';
import { judgeDrafts, type Drafted } from './draft-report.ts';
import { evalModel, expectedCost, fingerprintsOf } from './model.ts';
import { printChecks, runDirectory, save } from './result.ts';

const { values: { model, only } } = parseArgs({ options: { model: { type: 'string', default: DRAFT_MODEL }, only: { type: 'string' } } });

const [client, pool] = [await connect(), openPool()];
try {
  // 参考答案就是正在运行的发布
  if ((await changedFiles(client)).length > 0) throw new Error('正在运行的发布和工作目录不同，先执行 pnpm release:create --by <经办> --reviewed-by <复核> --use');
  const [base, run] = [await loadBase(client), await activeRun(client)];
  const { exams, skipped } = await loadExams(base, run, only?.split(',') ?? []);
  if (skipped.length > 0) console.log(`还没有发布过、没有参考答案的跳过：${skipped.join('、')}`);
  if (exams.length === 0) throw new Error(`没有可以考的文档：${only}`);
  const jobs = jobsOf(exams);
  console.log(`${model}，${exams.length} 份文档，起草 ${jobs.length} 遍。预计调用 ${jobs.length} 到 ${jobs.length * MAX_CALLS} 次，约 ${showCost(await expectedCost(client, ['eval-draft'], model, jobs.length))}`);

  const at = new Date();
  const directory = runDirectory('draft', at, only ? `${model}-only` : model);
  const { llm, calls } = evalModel(pool, 'eval-draft', model);
  const started = performance.now();
  const drafts = await inParallel(jobs, ({ exam }) => draftRule(llm, model, exam.doc, base).catch((e: unknown) => `${exam.name}：${String(e)}`), 5);
  const seconds = (performance.now() - started) / 1000;

  const drafted: Drafted[] = [];
  const failures: string[] = [];
  for (const [i, draft] of drafts.entries()) {
    const { exam, output } = jobs[i]!;
    if (typeof draft === 'string') {
      failures.push(draft);
      continue;
    }
    drafted.push({ exam, output, draft });
    // 模型的输出最先写下来。后面的预览出错不耽误打分，打分出错也可以用 pnpm eval:regrade 重来
    await review(client, draft, base, { drafts: join(directory, 'drafts', output), report: join(directory, 'review', `${output}.md`) })
      .catch((e: unknown) => failures.push(`${output} 的评审报告：${String(e)}`));
  }
  if (drafted.length === 0) throw new Error(`一份都没有跑完：${failures.join('；')}`);

  const { result, report, scores } = await judgeDrafts({ at: at.toISOString(), model, fingerprints: fingerprintsOf(calls) }, drafted, failures, run);
  const path = save(directory, result, report);
  printChecks(result);
  for (const s of scores) if (s.hidden && !s.hidden.ok) console.log(`${s.output}：藏着的要求${s.hidden.outcome}`);
  for (const f of failures) console.log(`没有跑完 ${f}`);
  console.log(`起草 ${scores.length} 遍，调用 ${calls.length} 次，${showCost(sumCost(calls.map((c) => c.usage?.costUsd ?? 0)))}，模型部分用了 ${seconds.toFixed(0)} 秒。报告  ${path}`);
  if (failures.length > 0) process.exitCode = 1;
} finally {
  await Promise.all([client.end(), pool.end()]);
}
