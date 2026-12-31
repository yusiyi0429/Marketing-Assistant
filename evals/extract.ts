// 从活动文档抽候选，和手写的本体比，量漏抽和多抽。真的调用模型，有费用，只手动跑。
// 用法：pnpm eval:extract [--runs 3] [--model deepseek-v4-pro] [--no-thinking] [--max-usd 0.1]；改了判分以后重新判，不调用模型：pnpm eval:extract --from build/evals/extract/<目录>
// 开发库只读：调用记录和模型的原文都写在结果目录的 outputs.json 里，不写 app.llm_call，所以 pnpm llm:usage 看不到这些调用。
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { MAX_CALLS } from '../src/agents/draft.ts';
import { DRAFT_MODEL, ROOT } from '../src/config.ts';
import { openPool } from '../src/db/client.ts';
import { extractDocuments, proposeNames, readDocuments, readNames, type Attempt, type DocumentRun } from '../src/extract/documents.ts';
import { extract } from '../src/extract/extract.ts';
import { deepseek, type LlmCall } from '../src/llm/client.ts';
import { limited } from '../src/llm/limit.ts';
import { showCost, sumCost } from '../src/llm/price.ts';
import { loadSemantics } from '../src/semantic/semantics.ts';
import { reportOf, summaryOf } from './extract-report.ts';
import { scoreDocuments, scoreNames } from './extract-score.ts';
import { runDirectory } from './result.ts';

const { values: { model: wanted, from, runs: repeat, 'no-thinking': plain, 'max-usd': budget } } = parseArgs({ options: {
  model: { type: 'string', default: DRAFT_MODEL }, from: { type: 'string' }, runs: { type: 'string', default: '3' }, 'no-thinking': { type: 'boolean', default: false }, 'max-usd': { type: 'string', default: '0.1' },
} });
const maxUsd = Number(budget);
if (!(maxUsd > 0)) throw new Error(`--max-usd 要写成大于 0 的数，现在是 ${budget}`);
const times = Number(repeat);
if (!Number.isInteger(times) || times < 1) throw new Error(`--runs 要写成正整数，现在是 ${repeat}`);

type Outputs = { model: string; thinking?: boolean; names: Attempt | null; docs: { path: string; text: string }[]; runs: Attempt[][]; failures: string[]; calls: LlmCall[] };

const pool = openPool();
try {
  const [{ tables }, semantics] = [await extract(pool), await loadSemantics()];

  async function ask(): Promise<{ outputs: Outputs; directory: string }> {
    const docs = readdirSync(join(ROOT, 'campaign_docs')).filter((name) => name.endsWith('.md')).sort()
      .map((name) => ({ path: `campaign_docs/${name}`, text: readFileSync(join(ROOT, 'campaign_docs', name), 'utf8') }));
    const most = 1 + times * MAX_CALLS;
    console.log(`${wanted}，${docs.length} 份文档一次给，抽 ${times} 遍，调用 ${1 + times} 到 ${most} 次，思考${plain ? '关' : '开'}，费用不超过 ${maxUsd} 美元`);
    const directory = runDirectory('extract', new Date(), plain ? `${wanted}-no-thinking` : wanted);
    const [calls, failures]: [LlmCall[], string[]] = [[], []];
    const llm = limited(deepseek(async (c) => { calls.push(c); }), { calls: most, usd: maxUsd });
    const failed = (what: string) => (e: unknown) => { failures.push(`${what}：${String(e)}`); return null; };
    const one = (n: number) => extractDocuments(llm, wanted, docs, tables.candidates, !plain).catch(failed(`第 ${n} 遍`));
    const spent = () => sumCost(calls.map((c) => c.usage?.costUsd ?? 0)) ?? 0;
    // 先跑一遍，照它的费用估全部。估出来超过上限的，这时候就停，不要跑到一半才停
    const names = await proposeNames(llm, wanted, tables.candidates, !plain).catch(failed('起名'));
    const before = spent();
    const runs = [await one(1)];
    const whole = before + (spent() - before) * times;
    if (whole > maxUsd) failures.push(`只跑了 1 遍：照它的费用，${times} 遍约 ${showCost(whole)}，超过上限 ${maxUsd} 美元`);
    else runs.push(...await Promise.all(Array.from({ length: times - 1 }, (_, i) => one(i + 2))));
    const outputs = { model: wanted, thinking: !plain, names, docs, runs: runs.flatMap((r) => (r ? [r.attempts] : [])), failures, calls };
    // 先存下来，后面判分出错也不用再花钱
    writeFileSync(join(directory, 'outputs.json'), `${JSON.stringify(outputs, null, 2)}\n`);
    return { outputs, directory };
  }

  const { outputs, directory } = from === undefined ? await ask() : { outputs: JSON.parse(readFileSync(join(from, 'outputs.json'), 'utf8')) as Outputs, directory: from };
  const { model, docs, calls } = outputs;
  const runs = outputs.runs.map((attempts) => readDocuments(docs, attempts));
  const names = outputs.names && readNames(outputs.names);
  const failures = [
    ...outputs.failures, ...runs.flatMap((r, i) => (r.candidates === null ? [`第 ${i + 1} 遍：${r.problems.join('；')}`] : [])),
    ...(names && 'problems' in names ? [`起名：${names.problems.join('；')}`] : []),
  ];
  const judge = (some: DocumentRun[]) => scoreDocuments(some, docs, tables.candidates, semantics);
  const scored = {
    model, docs, runs, failures, ...judge(runs), each: runs.map((r) => judge([r])),
    names: names && 'value' in names ? scoreNames(names.value, tables.candidates, semantics) : [], costs: calls.map((c) => c.usage?.costUsd ?? 0),
  };
  const report = join(directory, 'report.md');
  writeFileSync(report, reportOf(scored));
  writeFileSync(join(directory, 'result.json'), `${JSON.stringify({ judged: scored.judged, expected: scored.expected, names: scored.names, dropped: runs.flatMap((r) => r.dropped) }, null, 2)}\n`);
  scored.each.forEach((one, i) => { console.log(`第 ${i + 1} 遍`); console.table(summaryOf(one)); });
  for (const f of failures) console.log(`没有跑完 ${f}`);
  console.log(`调用 ${calls.length} 次，${showCost(sumCost(scored.costs))}。报告  ${relative(ROOT, report)}`);
  if (failures.length > 0) process.exitCode = 1;
} finally {
  await pool.end();
}
