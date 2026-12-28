// 起草评测：活动文档逐份起草，和手写的口径、活动事实比。真的调用模型，有费用，只手动跑。
// 用法：pnpm eval:draft [--model deepseek-v4-pro] [--only first_card_offer,fund_top_up]
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { ruleFileOf, type ActivityDoc } from '../src/agents/draft-check.ts';
import { EXAMPLES } from '../src/agents/draft-prompt.ts';
import { draftRule, loadBase, MAX_CALLS, review } from '../src/agents/draft.ts';
import { BUILD_DIR, DRAFT_MODEL, ROOT } from '../src/config.ts';
import { connect, openPool } from '../src/db/client.ts';
import { changedFiles } from '../src/engine/release.ts';
import { recordCall } from '../src/llm/calls.ts';
import { deepseek, type Llm } from '../src/llm/client.ts';
import { showCost, sumCost } from '../src/llm/price.ts';
import { inParallel } from '../src/parallel.ts';
import { samePopulation, score, summarize, type Score } from './draft-score.ts';

const { values: { model, only } } = parseArgs({ options: { model: { type: 'string', default: DRAFT_MODEL }, only: { type: 'string' } } });
const directory = join(BUILD_DIR, 'evals', 'draft', only ? `${model}-only` : model); // 只跑几份的，不盖掉整轮的结果

const [client, pool] = [await connect(), openPool()];
try {
  // 参考答案就是正在运行的发布
  if ((await changedFiles(client)).length > 0) throw new Error('正在运行的发布和工作目录不同，先执行 pnpm release:create --by <经办> --reviewed-by <复核> --use');
  const names = readdirSync(join(ROOT, 'campaign_docs')).filter((f) => f.endsWith('.md')).map((f) => basename(f, '.md')).sort();
  const wanted = names.filter((name) => !only || only.split(',').includes(name))
    .map((name) => ({ name, path: `campaign_docs/${name}.md`, text: readFileSync(join(ROOT, 'campaign_docs', `${name}.md`), 'utf8') }));
  const base = await loadBase(client);
  const referenceOf = (doc: ActivityDoc) => base.semantics.campaigns.find((c) => c.definedIn === ruleFileOf(doc));
  const docs = wanted.filter(referenceOf);
  if (docs.length < wanted.length) console.log(`还没有发布过、没有参考答案的跳过：${wanted.filter((d) => !referenceOf(d)).map((d) => d.name).join('、')}`);
  console.log(`${model}，${docs.length} 份文档，预计调用 ${docs.length} 到 ${docs.length * MAX_CALLS} 次`);

  const call = deepseek(recordCall(pool));
  const llm: Llm = (request) => call({ ...request, purpose: 'eval-draft' });
  const started = performance.now();
  const runs = await inParallel(docs, (doc) => draftRule(llm, model, doc, base).catch((e: unknown) => `${doc.name}：${String(e)}`), 5);
  const seconds = (performance.now() - started) / 1000;

  const scores: Score[] = [];
  const failures = runs.filter((r) => typeof r === 'string');
  for (const [i, run] of runs.entries()) {
    if (typeof run === 'string') continue;
    const { name } = docs[i]!;
    try {
      const preview = await review(client, run, base, { drafts: join(directory, 'drafts', name), report: join(directory, 'review', `${name}.md`) });
      scores.push(score(run, preview, referenceOf(run.doc)!));
    } catch (e) {
      failures.push(`${name}：${String(e)}`); // 钱已经花了，别的照样打分
    }
  }
  const graded = scores.filter((s) => !EXAMPLES.includes(basename(s.doc, '.md')));
  const summary = summarize(graded);

  console.table(scores.map((s) => ({
    文档: basename(s.doc, '.md') + (graded.includes(s) ? '' : '（示例，不计分）'), 调用: s.problems.length, 通过检查: s.passed,
    人群: samePopulation(s) ? '相同' : s.population ? `多 ${s.population.added} 少 ${s.population.removed}` : '没有口径',
    不同的事实: s.wrongFacts.map((w) => w.fact).join('、'), 缺词: s.missingTerms.join('、'), 秒: Number((s.ms / 1000).toFixed(1)),
  })));
  console.table(Object.fromEntries(Object.entries(summary).map(([name, [hit, total]]) => [name, { 结果: `${hit}/${total}`, 比例: total === 0 ? '' : `${((100 * hit) / total).toFixed(0)}%` }])));
  for (const s of scores) {
    for (const [i, problems] of s.problems.entries()) for (const p of problems) console.log(`${basename(s.doc, '.md')} 第 ${i + 1} 次：${p}`);
    for (const { fact, draft, reference } of s.wrongFacts) console.log(`${basename(s.doc, '.md')} ${fact}\n  草稿  ${draft}\n  参考  ${reference}`);
  }
  for (const f of failures) console.log(`没有跑完 ${f}`);
  const calls = scores.reduce((n, s) => n + s.problems.length, 0);
  console.log(`跑完 ${scores.length} 份，调用 ${calls} 次，${showCost(sumCost(scores.map((s) => s.costUsd)))}，模型部分用了 ${seconds.toFixed(1)} 秒（同时 5 份）`);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'result.json'), `${JSON.stringify({ model, releaseId: base.releaseId, asOf: base.asOf, summary, scores, failures }, null, 2)}\n`);
  console.log(`明细  ${relative(ROOT, directory)}/`);
  if (failures.length > 0) process.exitCode = 1;
} finally {
  await Promise.all([client.end(), pool.end()]);
}
