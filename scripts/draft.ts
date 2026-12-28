// 从一份活动文档起草口径和活动事实，写出草稿和评审报告。不改 rules/ 和 ontology/。
// 用法：pnpm draft:create campaign_docs/pension_week.md [--model deepseek-v4-pro]
import { readFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { draftRule, loadBase, review } from '../src/agents/draft.ts';
import { BUILD_DIR, DRAFT_MODEL, ROOT } from '../src/config.ts';
import { connect } from '../src/db/client.ts';
import { recordCall } from '../src/llm/calls.ts';
import { deepseek } from '../src/llm/client.ts';

const { values, positionals: [path] } = parseArgs({ allowPositionals: true, options: { model: { type: 'string', default: DRAFT_MODEL } } });

const client = await connect();
try {
  if (path === undefined || !path.endsWith('.md')) throw new Error('用法：pnpm draft:create <活动文档.md> [--model deepseek-v4-pro]');
  const doc = { path: relative(ROOT, path), text: readFileSync(path, 'utf8') };
  if (dirname(doc.path) !== 'campaign_docs') throw new Error('活动文档要放在 campaign_docs/ 下，发布时会到那里核对引文');
  const name = basename(path, '.md');
  const output = { drafts: join(BUILD_DIR, 'drafts', name), report: join(BUILD_DIR, 'review', `${name}.md`) };

  const base = await loadBase(client);
  const run = await draftRule(deepseek(recordCall(client)), values.model, doc, base);
  const preview = await review(client, run, base, output);

  const { problems, draft } = run.attempts.at(-1)!;
  if (run.status === 'needs_human') console.log(`调了 ${run.attempts.length} 次都没有通过检查，需人工处理：\n  ${problems.join('\n  ')}`);
  if (run.status === 'missing_terms') console.log(`有 ${draft!.missing_terms.length} 个缺词，等本体变更定下来再起草：${draft!.missing_terms.map((t) => t.phrase).join('；')}`);
  if (preview) console.log(`通过检查，调了 ${run.attempts.length} 次。命中 ${preview.hits} 人${preview.change ? `，比正在运行的版本多 ${preview.change.added} 人、少 ${preview.change.removed} 人` : ''}`);
  console.log(`评审报告  ${relative(ROOT, output.report)}\n草稿      ${relative(ROOT, output.drafts)}/`);
  if (run.status !== 'ready') process.exitCode = 1;
} finally {
  await client.end();
}
