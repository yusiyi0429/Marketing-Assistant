// 口径起草的流水线：取词汇表，调模型，程序检查，不通过就带着报错重来，影响预览，评审报告。
// 步骤是固定的，模型只管写草稿。结果只写到 build/ 下，放进 rules/ 和 ontology/ 是人的事。见实施计划第 11 节。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ChatCompletionMessageParam } from 'openai/resources';
import type { Client } from 'pg';
import { previewDraft, type Preview } from '../engine/preview.ts';
import { devStack } from '../engine/processes.ts';
import { activeRun, releasedFiles, workingFunctions } from '../engine/release.ts';
import type { Llm, Usage } from '../llm/client.ts';
import { stockedClasses } from '../quality/products.ts';
import { parseRules } from '../rules/load.ts';
import { loadSemantics } from '../semantic/semantics.ts';
import { checkDraft, type ActivityDoc, type Base, type Outcome } from './draft-check.ts';
import { retryPrompt, systemPrompt } from './draft-prompt.ts';
import { reviewReport } from './draft-report.ts';

/** 每份文档最多调几次模型。 */
export const MAX_CALLS = 3;

/** 从内容上看不出来，重新判存着的输出时要照抄。 */
export const CUT_SHORT = '输出在中途断了';

export type Attempt = Outcome & { content: string; usage: Usage; ms: number };
export type DraftRun = {
  doc: ActivityDoc;
  model: string;
  /** 可以评审；有缺词，等本体变更定下来；试了 3 次都没有通过检查，要人处理。 */
  status: 'ready' | 'missing_terms' | 'needs_human';
  attempts: Attempt[];
};

/** 除了函数，几样东西要出自同一个发布，读的时候不让切换。 */
export async function loadBase(client: Client, stack = devStack): Promise<Base> {
  await client.query('BEGIN');
  try {
    const { releaseId, asOf, campaigns } = await activeRun(client, stack);
    const [rules, semantics] = [parseRules(await releasedFiles(client)), await loadSemantics(stack.fuseki.endpoint)];
    return { releaseId, asOf, campaigns, rules, semantics, stocked: await stockedClasses(client, semantics), functions: workingFunctions() };
  } finally {
    await client.query('COMMIT');
  }
}

/** 第 1 到第 3 步。 */
export async function draftRule(llm: Llm, model: string, doc: ActivityDoc, base: Base): Promise<DraftRun> {
  const messages: ChatCompletionMessageParam[] = [
    { role: 'system', content: systemPrompt(base) },
    { role: 'user', content: doc.text },
  ];
  const attempts: Attempt[] = [];
  for (;;) {
    const { message, complete, usage, ms } = await llm({ purpose: 'draft', model, messages, thinking: true, json: true });
    const content = message.content ?? '';
    const outcome = checkDraft(content, doc, base);
    if (!complete) outcome.problems.unshift(CUT_SHORT);
    attempts.push({ ...outcome, content, usage, ms });
    if (outcome.problems.length === 0) return { doc, model, status: outcome.draft!.missing_terms.length > 0 ? 'missing_terms' : 'ready', attempts };
    if (attempts.length === MAX_CALLS) return { doc, model, status: 'needs_human', attempts };
    // 空白的回复没有东西可改，原样再问一次
    if (content.trim() !== '') messages.push({ role: 'assistant', content }, { role: 'user', content: retryPrompt(outcome.problems) });
  }
}

/** 第 4、5 步：写草稿、预览、写评审报告。通过检查、又没有缺词的才有口径文件，别的只留下模型的输出。 */
export async function review(
  client: Client, run: DraftRun, base: Base, output: { drafts: string; report: string }, stack = devStack,
): Promise<Preview | null> {
  // 上次的草稿和报告先删掉：这次没通过，或者中途出错时，不能留着上次的
  for (const path of [output.drafts, output.report]) rmSync(path, { recursive: true, force: true });
  mkdirSync(output.drafts, { recursive: true });
  const attempts = run.attempts.map(({ content, problems, usage, ms }) => ({ content, problems, usage, ms }));
  writeFileSync(join(output.drafts, 'attempts.json'), `${JSON.stringify({ doc: run.doc.path, model: run.model, status: run.status, attempts }, null, 2)}\n`);

  let preview: Preview | null = null;
  const { checked } = run.attempts.at(-1)!;
  if (run.status === 'ready') {
    for (const [name, content] of Object.entries(checked!.files)) writeFileSync(join(output.drafts, name), content);
    preview = await previewDraft(client, checked!.manifest, output.drafts, base, stack);
  }
  mkdirSync(dirname(output.report), { recursive: true });
  writeFileSync(output.report, reviewReport(run, base, preview, output.drafts));
  return preview;
}
