// 从活动文档抽候选：模型起草，程序核对。约定见实施计划第 16 节的 M7。
// 模型看得到的只有表名、列名、类型和一份文档。看不到手写的本体，也没有数据里的取值。
import type { ChatCompletionMessageParam } from 'openai/resources';
import * as z from 'zod';
import { CUT_SHORT, MAX_CALLS } from '../agents/draft.ts';
import type { ActivityDoc } from '../agents/draft-check.ts';
import { retryPrompt } from '../agents/draft-prompt.ts';
import { fill, readPrompt } from '../agents/template.ts';
import type { Llm, LlmReply, Usage } from '../llm/client.ts';
import { squeeze } from '../rules/compile.ts';
import { showPath } from '../rules/load.ts';
import type { Path } from '../rules/schema.ts';
import type { TableCandidate } from './candidate.ts';

const text = z.string().regex(/\S/, '不能是空白');
const documentCandidate = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('class'), label: text, name: text, parent: text.nullable(), definition: text, quote: text }),
  z.strictObject({ kind: z.literal('property'), label: text, name: text, of: text, type: z.enum(['text', 'integer', 'number', 'date', 'boolean', 'concept']), definition: text, quote: text }),
  z.strictObject({ kind: z.literal('synonym'), phrase: text, of: text, quote: text }),
]);
export type DocumentCandidate = z.infer<typeof documentCandidate>;
const candidatesSchema = z.strictObject({ candidates: z.array(documentCandidate) });
const namesSchema = z.strictObject({ tables: z.record(z.string(), text), columns: z.record(z.string(), text) });
export type Names = z.infer<typeof namesSchema>;

/** 模型写了、程序扔掉的。 */
export type Dropped = { candidate: DocumentCandidate; reason: string };
export type Attempt = { content: string; complete: boolean; usage: Usage; ms: number };
/** 结构一直没有通过的，candidates 是 null。 */
export type DocumentRun = { doc: string; attempts: Attempt[]; candidates: DocumentCandidate[] | null; dropped: Dropped[]; problems: string[] };

const describeType = (c: TableCandidate) => (c.kind === 'relation' ? '外键' : c.kind === 'property' ? c.type.replace('xsd:', '') : '');
/** 给模型看的表结构。只有名字和类型，取值和行数都不写。 */
export function describeTables(candidates: TableCandidate[]): string {
  const columns = candidates.filter((c) => c.kind === 'property' || c.kind === 'relation');
  return candidates.filter((c) => c.kind === 'class')
    .map(({ table }) => `- \`${table}\`：${columns.filter((c) => c.table === table).map((c) => `\`${table}.${c.column}\` ${describeType(c)}`).join('，')}`).join('\n');
}

/** 能解析、结构也对的才有 value。 */
function read<T>(schema: z.ZodType<T>, { content, complete }: Pick<Attempt, 'content' | 'complete'>): { value: T } | { problems: string[] } {
  if (!complete) return { problems: [CUT_SHORT] };
  if (content.trim() === '') return { problems: ['返回的内容是空白'] };
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch (e) {
    return { problems: [`不是合法的 json：${(e as Error).message}`] };
  }
  const parsed = schema.safeParse(json);
  return parsed.success ? { value: parsed.data } : { problems: parsed.error.issues.map((i) => `${showPath(i.path as Path)}  ${i.message}`) };
}

/** 原句在文档里找不到的，扔掉。 */
function reasonToDrop(c: DocumentCandidate, doc: ActivityDoc): string | null {
  if (!squeeze(doc.text).includes(squeeze(c.quote))) return '文档里找不到这句原文';
  if (c.kind !== 'synonym') return null;
  if (!squeeze(c.quote).includes(squeeze(c.phrase))) return '原句里没有这个叫法';
  return c.phrase === c.of ? '和它说的概念是同一个词' : null;
}

/** 存着的输出重新判一遍，不用再调用模型。 */
export function readDocument(doc: ActivityDoc, attempts: Attempt[]): DocumentRun {
  const result = read(candidatesSchema, attempts.at(-1)!);
  if ('problems' in result) return { doc: doc.path, attempts, candidates: null, dropped: [], problems: result.problems };
  const judged = result.value.candidates.map((candidate) => ({ candidate, reason: reasonToDrop(candidate, doc) }));
  return {
    doc: doc.path, attempts, problems: [],
    candidates: judged.flatMap(({ candidate, reason }) => (reason === null ? [candidate] : [])),
    dropped: judged.flatMap(({ candidate, reason }) => (reason === null ? [] : [{ candidate, reason }])),
  };
}

const attemptOf = ({ message, complete, usage, ms }: LlmReply): Attempt => ({ content: message.content ?? '', complete, usage, ms });

/** 一份文档。只有结构不对才重来，原句不对的扔掉那一条就行。 */
export async function extractDocument(llm: Llm, model: string, doc: ActivityDoc, tables: TableCandidate[], thinking = true): Promise<DocumentRun> {
  const messages: ChatCompletionMessageParam[] = [
    { role: 'system', content: fill(readPrompt('extract/document.md'), { tables: describeTables(tables) }) },
    { role: 'user', content: doc.text },
  ];
  const attempts: Attempt[] = [];
  for (;;) {
    const attempt = attemptOf(await llm({ purpose: 'extract', model, messages, thinking, json: true }));
    attempts.push(attempt);
    const run = readDocument(doc, attempts);
    if (run.candidates !== null || attempts.length === MAX_CALLS) return run;
    if (attempt.content.trim() !== '') messages.push({ role: 'assistant', content: attempt.content }, { role: 'user', content: retryPrompt(run.problems) });
  }
}

/** 给表和列起中文名，只问一次。 */
export async function proposeNames(llm: Llm, model: string, tables: TableCandidate[], thinking = true): Promise<Attempt> {
  return attemptOf(await llm({
    purpose: 'extract', model, thinking, json: true,
    messages: [{ role: 'system', content: readPrompt('extract/names.md') }, { role: 'user', content: describeTables(tables) }],
  }));
}
export const readNames = (attempt: Attempt): { value: Names } | { problems: string[] } => read(namesSchema, attempt);
