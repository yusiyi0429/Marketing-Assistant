// 跑数据质量检查，结果写进 app.dq_result。有一项不合格就以退出码 1 结束。
// 用法：pnpm data:check
import { connect } from '../src/db/client.ts';
import { checkQuality, saveResults } from '../src/quality/check.ts';
import { loadBindings } from '../src/semantic/bindings.ts';
import { loadConstraints } from '../src/semantic/constraints.ts';
import { loadVocabulary } from '../src/semantic/vocabulary.ts';

const [bindings, constraints, vocabulary] = await Promise.all([loadBindings(), loadConstraints(), loadVocabulary()]);
const client = await connect();
try {
  const results = await checkQuality(client, bindings, constraints, vocabulary);
  await saveResults(client, results);
  const mark = { pass: '通过', fail: '不合格', info: '可为空' };
  for (const r of results) {
    const ratio = r.total === 0 ? '-' : `${((100 * r.bad) / r.total).toFixed(2)}%`;
    console.log([mark[r.status].padEnd(4, '　'), r.check.padEnd(28), `${r.bad}/${r.total}`.padStart(16), ratio.padStart(8), r.detail ?? ''].join('  ').trimEnd());
  }
  const failed = results.filter((r) => r.status === 'fail');
  console.log(failed.length === 0 ? `${results.length} 项检查，没有不合格` : `${results.length} 项检查，${failed.length} 项不合格`);
  if (failed.length > 0) process.exitCode = 1;
} finally {
  await client.end();
}
