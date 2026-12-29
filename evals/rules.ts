// 规则回归：把 pnpm test 里核对规则的几个文件单独跑一遍，写成一份报告。不调用模型，要先 pnpm stack:up。
// 用法：pnpm eval:rules。有没通过的，退出码为 1
import { relative } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { startVitest, type TestCase } from 'vitest/node';
import { ROOT } from '../src/config.ts';
import { connect } from '../src/db/client.ts';
import { activeRun } from '../src/engine/release.ts';
import { runDirectory, save } from './result.ts';
import { casesOf, rulesReport, type RuleTest } from './rules-report.ts';

/** 跑哪几个文件。没有写在 describe 里的测试，归到这里写的类别。 */
const FILES: Record<string, string> = {
  'test/integration/forms.test.ts': '写法对账',
  'test/integration/engine.test.ts': '引擎',
  'test/integration/reconcile.test.ts': '绑定对账',
  'test/integration/synth.test.ts': '合成数据',
  'test/unit/golden.test.ts': '黄金客户',
};

function ruleTest(test: TestCase): RuleTest {
  const file = relative(ROOT, test.module.moduleId);
  const result = test.result();
  const passed = result.state === 'passed';
  const errors = result.state === 'failed' ? [...result.errors] : [];
  let group = FILES[file]!;
  let parent = test.parent;
  for (; parent.type === 'suite'; parent = parent.parent) {
    group = parent.name;
    errors.push(...parent.errors());
  }
  errors.push(...parent.errors()); // 准备工作出错时，测试没有跑到，原因记在外层
  const error = errors.map((e) => [e.message, e.diff].filter(Boolean).join('\n')).join('\n\n');
  return { file, group, title: test.name, passed, customers: test.meta().customers ?? null, error: passed ? null : stripVTControlCharacters(error) };
}

const client = await connect();
const run = await activeRun(client).finally(() => client.end());
const at = new Date();
const vitest = await startVitest(Object.keys(FILES), { run: true, watch: false });
const modules = vitest.state.getTestModules();
const tests = modules.flatMap((m) => [...m.children.allTests()].map(ruleTest));
await vitest.close();
const missing = Object.keys(FILES).filter((file) => !tests.some((t) => t.file === file));
if (missing.length > 0) throw new Error(`没有跑起来：${missing.join('、')}，原因在上面`);

const result = { suite: 'rules' as const, at: at.toISOString(), model: null, fingerprints: [], releaseId: run.releaseId, asOf: run.asOf, cases: casesOf(tests), costs: {} };
const seconds = (Date.now() - at.getTime()) / 1000;
const report = save(runDirectory('rules', at), result, rulesReport(tests, result, seconds, run.campaigns));
const failed = tests.filter((t) => !t.passed).length;
console.log(`${failed === 0 ? `${tests.length} 条全部通过` : `${tests.length} 条里有 ${failed} 条没有通过`}，用了 ${seconds.toFixed(0)} 秒。报告  ${report}`);
if (failed > 0) process.exitCode = 1;
