// 从表结构和现有的口径抽本体的候选，和手写的本体比，说清多抽了什么、漏了什么。只读，不调用模型。用法：pnpm ontology:extract
import { join, relative } from 'node:path';
import { BUILD_DIR, ROOT } from '../src/config.ts';
import { connect, openPool } from '../src/db/client.ts';
import { changedFiles } from '../src/engine/release.ts';
import { extract, writeExtraction } from '../src/extract/extract.ts';
import { summaryOf } from '../src/extract/report.ts';

const pool = openPool();
const client = await connect();
try {
  const extraction = await extract(pool);
  const { tables: { values, skipped }, coverage, release, asOf } = extraction;
  console.log(`发布 ${release}，基准日 ${asOf}`);
  console.table(summaryOf(extraction));
  console.log(`取值：本体里有 ${values.reference} 个，抽到 ${values.found} 个。没有抽的列 ${skipped.length} 个`);
  console.log(`整个本体 ${coverage.terms} 个类和属性：表结构给得出 ${coverage.tables} 个，口径另外给得出 ${coverage.rules} 个，两路都给不出来 ${coverage.uncovered.length} 个`);
  const { candidates, report } = writeExtraction(extraction, join(BUILD_DIR, 'extract'));
  console.log(`写在 ${relative(ROOT, report)} 和 ${relative(ROOT, candidates)}`);
  const changed = await changedFiles(client);
  if (changed.length > 0) console.log(`注意：比的是正在运行的发布。工作目录里有 ${changed.length} 个文件和它不同：${changed.join('、')}`);
} finally {
  await client.end();
  await pool.end();
}
