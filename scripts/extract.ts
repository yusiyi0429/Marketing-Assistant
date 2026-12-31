// 从表结构和现有的口径抽本体的候选，和手写的本体比，说清多抽了什么、漏了什么。只读，不调用模型。用法：pnpm ontology:extract
// 加 --save 把本体里没有的存进 app.candidate，在抽取页上处置；再加 --documents build/evals/extract/<目录>，连同 pnpm eval:extract 存下的那份文档结果。
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { BUILD_DIR, ROOT } from '../src/config.ts';
import { connect, createAppTables, openPool } from '../src/db/client.ts';
import { onRelease } from '../src/engine/evaluate.ts';
import { devStack } from '../src/engine/processes.ts';
import { changedFiles, workingDocs } from '../src/engine/release.ts';
import { extract, writeExtraction } from '../src/extract/extract.ts';
import { fromDocuments, fromExtraction } from '../src/extract/records.ts';
import { summaryOf } from '../src/extract/report.ts';
import { saveCandidates } from '../src/extract/store.ts';

const { values: { save, documents } } = parseArgs({ options: { save: { type: 'boolean', default: false }, documents: { type: 'string' } } });
if (documents !== undefined && !save) throw new Error('--documents 要和 --save 一起写');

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
  if (save) {
    const fromStored = documents === undefined ? [] : await onRelease(pool, devStack)(({ semantics }) => fromDocuments(documents, workingDocs(), semantics.vocabulary));
    const extracted = [...fromExtraction(extraction), ...fromStored];
    await createAppTables(client); // 换了新版代码、还没有 stack:up 过的，没有这张表
    await saveCandidates(client, extracted);
    const fresh = extracted.filter((e) => !e.isKnown);
    console.log(`存了 ${fresh.length} 条候选：${['tables', 'rules', 'documents'].map((source, i) => `${['表结构', '现有口径', '活动文档'][i]} ${fresh.filter((e) => e.record.source === source).length} 条`).join('，')}。本体里已经有的 ${extracted.length - fresh.length} 条没有存`);
  }
  const changed = await changedFiles(client);
  if (changed.length > 0) console.log(`注意：比的是正在运行的发布。工作目录里有 ${changed.length} 个文件和它不同：${changed.join('、')}`);
} finally {
  await client.end();
  await pool.end();
}
