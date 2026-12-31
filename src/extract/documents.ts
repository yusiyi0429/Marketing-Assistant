// 从活动文档抽候选：模型起草，程序核对。约定见实施计划第 16 节的 M7。
// 模型看得到的只有表名、列名、类型和全部文档。看不到手写的本体，也没有数据里的取值。
// 文档一次全给：一份一份给，它分不出哪些是各份都有的，会把一份文档自己的门槛都写成概念。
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
/** 原句，和它在第几份文档里，从 1 数起。 */
const quotes = z.array(z.strictObject({ doc: z.int(), quote: text })).min(1);
const documentCandidate = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('class'), label: text, name: text, parent: text.nullable(), definition: text, quotes }),
  z.strictObject({ kind: z.literal('property'), label: text, name: text, of: text, type: z.enum(['text', 'integer', 'number', 'date', 'boolean', 'concept']), definition: text, quotes }),
  z.strictObject({ kind: z.literal('synonym'), phrase: text, of: text, quotes }),
]);
export type DocumentCandidate = z.infer<typeof documentCandidate>;
const candidatesSchema = z.strictObject({ candidates: z.array(documentCandidate) });
const namesSchema = z.strictObject({ tables: z.record(z.string(), text), columns: z.record(z.string(), text) });
export type Names = z.infer<typeof namesSchema>;

/** 模型写了、程序扔掉的。 */
export type Dropped = { candidate: DocumentCandidate; reason: string };
export type Attempt = { content: string; complete: boolean; usage: Usage; ms: number };
/** 结构一直没有通过的，candidates 是 null。 */
export type DocumentRun = { attempts: Attempt[]; candidates: DocumentCandidate[] | null; dropped: Dropped[]; problems: string[] };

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

/** 去掉标题和名字最后的“活动”“方案”：“# 金卡节活动方案”和“金卡节活动”说的是同一个。 */
const bare = (name: string) => squeeze(name).replace(/(?:活动)?(?:方案)?$/, '');
const titleOf = (doc: ActivityDoc) => bare(/^# (.+)$/m.exec(doc.text)?.[1] ?? '');

/** 原句对不上的去掉；剩下的不够，或者不是一个概念的，整条扔掉。 */
function check(c: DocumentCandidate, docs: ActivityDoc[]): { candidate: DocumentCandidate } | { reason: string } {
  const found = c.quotes.filter(({ doc, quote }) => docs[doc - 1] !== undefined && squeeze(docs[doc - 1]!.text).includes(squeeze(quote)));
  if (found.length === 0) return { reason: '文档里找不到这句原文' };
  if (c.kind === 'property' && new Set(found.map((q) => q.doc)).size < 2) return { reason: '只有一份文档写了' };
  if (c.kind === 'class' && docs.some((doc) => titleOf(doc) !== '' && titleOf(doc) === bare(c.label))) return { reason: '是一份文档讲的那个活动，不是一类' };
  if (c.kind !== 'synonym') return { candidate: { ...c, quotes: found } };
  const said = found.filter(({ quote }) => squeeze(quote).includes(squeeze(c.phrase)));
  if (said.length === 0) return { reason: '原句里没有这个叫法' };
  return c.phrase === c.of ? { reason: '和它说的概念是同一个词' } : { candidate: { ...c, quotes: said } };
}

/** 存着的输出重新判一遍，不用再调用模型。 */
export function readDocuments(docs: ActivityDoc[], attempts: Attempt[]): DocumentRun {
  const result = read(candidatesSchema, attempts.at(-1)!);
  if ('problems' in result) return { attempts, candidates: null, dropped: [], problems: result.problems };
  const run: DocumentRun & { candidates: DocumentCandidate[] } = { attempts, candidates: [], dropped: [], problems: [] };
  for (const candidate of result.value.candidates) {
    const checked = check(candidate, docs);
    if ('reason' in checked) run.dropped.push({ candidate, reason: checked.reason });
    else run.candidates.push(checked.candidate);
  }
  return run;
}

export type Merged = {
  kind: DocumentCandidate['kind'];
  label: string;
  /** 模型起的英文名，和属性的类型。同义词没有。几遍写得不一样的，取多的。 */
  name: string | null;
  type: Extract<DocumentCandidate, { kind: 'property' }>['type'] | null;
  /** 类的上级，属性和同义词挂在什么上。几遍写得不一样的，多的在前。 */
  of: string[];
  definition: string | null;
  /** 每份文档留一句。doc 是第几份，从 1 数起。 */
  places: { doc: number; quote: string }[];
  /** 几遍抽到。 */
  times: number;
};
const most = <T>(values: T[]): T[] => [...Map.groupBy(values, (v) => v)].sort(([, a], [, b]) => b.length - a.length).map(([v]) => v);

/** 几遍都抽到的并成一条。 */
export function merge(runs: DocumentRun[]): Merged[] {
  const all = runs.flatMap((r, run) => (r.candidates ?? []).map((c) => ({ c, run })));
  // 同一个叫法说的是不同的东西，算两条
  const keyOf = (c: DocumentCandidate) => (c.kind === 'synonym' ? `${c.kind}:${c.phrase}:${c.of}` : `${c.kind}:${c.label}`);
  return [...Map.groupBy(all, ({ c }) => keyOf(c)).values()].map((group): Merged => {
    const { c } = group[0]!;
    return {
      kind: c.kind, label: c.kind === 'synonym' ? c.phrase : c.label, definition: c.kind === 'synonym' ? null : c.definition,
      name: most(group.flatMap(({ c: k }) => (k.kind === 'synonym' ? [] : k.name)))[0] ?? null,
      type: most(group.flatMap(({ c: k }) => (k.kind === 'property' ? k.type : [])))[0] ?? null,
      of: most(group.flatMap(({ c: k }) => (k.kind === 'class' ? k.parent ?? [] : k.of))),
      places: [...Map.groupBy(group.flatMap(({ c: k }) => k.quotes), (q) => q.doc).values()].map((same) => same[0]!),
      times: new Set(group.map((g) => g.run)).size,
    };
  });
}

const attemptOf = ({ message, complete, usage, ms }: LlmReply): Attempt => ({ content: message.content ?? '', complete, usage, ms });

/** 全部文档问一次。只有结构不对才重来，原句不对的扔掉那一条就行。 */
export async function extractDocuments(llm: Llm, model: string, docs: ActivityDoc[], tables: TableCandidate[], thinking = true): Promise<DocumentRun> {
  const messages: ChatCompletionMessageParam[] = [
    { role: 'system', content: fill(readPrompt('extract/document.md'), { tables: describeTables(tables) }) },
    { role: 'user', content: docs.map((doc, i) => `===== 第 ${i + 1} 份 =====\n${doc.text}`).join('\n') },
  ];
  const attempts: Attempt[] = [];
  for (;;) {
    const attempt = attemptOf(await llm({ purpose: 'extract', model, messages, thinking, json: true }));
    attempts.push(attempt);
    const run = readDocuments(docs, attempts);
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
