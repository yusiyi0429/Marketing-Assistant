// 两次回归放在一起，看哪里变差。不调用模型，只读存着的结果。
// 用法：pnpm eval:compare <rules|draft|chat> [前一次的目录名 后一次的目录名]，不写就比最近两次。--only 跑的只有写明了才比
import { writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { ROOT } from '../src/config.ts';
import { comparisonReport } from './comparison.ts';
import { load, pastRuns, SUITES, type Suite } from './result.ts';

const [suite, ...named] = process.argv.slice(2);
try {
  if (suite === undefined || !Object.hasOwn(SUITES, suite) || ![0, 2].includes(named.length)) throw new Error('用法：pnpm eval:compare <rules|draft|chat> [前一次的目录名 后一次的目录名]');
  const runs = pastRuns(suite as Suite);
  const chosen = named.length === 2
    ? named.map((name) => runs.find((run) => basename(run) === basename(name)) ?? name)
    : runs.filter((run) => !run.endsWith('-only')).slice(-2);
  const missing = chosen.find((run) => !runs.includes(run));
  if (missing !== undefined) throw new Error(`没有 ${missing} 这一次，有的是：${runs.map((run) => basename(run)).join('、') || '一次都没有'}`);
  if (chosen.length < 2) throw new Error(`${SUITES[suite as Suite]}还没有两次可比的结果，先跑 pnpm eval:${suite}`);
  const [before, after] = chosen as [string, string];
  const report = comparisonReport([load(before), basename(before)], [load(after), basename(after)]);
  const path = join(dirname(after), `compare-${basename(before)}-${basename(after)}.md`);
  writeFileSync(path, report);
  console.log(`${report}\n报告  ${relative(ROOT, path)}`);
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
