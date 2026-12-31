// 抽出来的候选，写成存进 app.candidate 的样子。三种来源都在这里：表结构和口径照 extract.ts 的结果，活动文档读存好的模型输出。
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Files } from '../engine/release.ts';
import { squeeze } from '../rules/compile.ts';
import { findTerms, type Vocabulary } from '../semantic/vocabulary.ts';
import type { CandidateRecord, DocumentRecord } from './candidate.ts';
import { merge, readDocuments, type Attempt } from './documents.ts';
import type { Extraction } from './extract.ts';
import { keyOf, shapeOf } from './rules.ts';

/** isKnown 是正在运行的发布里已经有了，不用再问人。 */
export type ExtractedRecord = { record: CandidateRecord; isKnown: boolean };

export function fromExtraction({ tables, rules }: Extraction): ExtractedRecord[] {
  const tableOf = new Map(tables.candidates.flatMap((c) => (c.kind === 'class' ? [[c.name, c.table] as const] : [])));
  return [
    ...tables.candidates.map((c) => ({ record: { ...c, toTable: c.kind === 'relation' ? tableOf.get(c.to) ?? null : null }, isKnown: c.ontology !== null })),
    ...rules.candidates.map((c) => ({ record: c, isKnown: c.ontology !== null })),
  ];
}

/** 这句话从第几行开始，从 1 数起。原句可以跨行，空白多少不算。 */
function lineOf(text: string, quote: string): number | null {
  const [lines, said] = [text.split('\n'), squeeze(quote)];
  const isIn = (from: number, to: number) => squeeze(lines.slice(from, to + 1).join('\n')).includes(said);
  const end = lines.findIndex((_, i) => isIn(0, i));
  return end < 0 ? null : lines.findLastIndex((_, i) => i <= end && isIn(i, end)) + 1;
}

/** 一遍里有时抽到、有时抽不到的不要，至少两遍都有才留。 */
const STEADY = 2;

/**
 * 读 pnpm eval:extract 存下的 outputs.json，不调用模型。原句对着 now 里现在的文档重新核对，改没了的那几句就不算。
 * 本体里有没有，只认标签和同义词。
 */
export function fromDocuments(directory: string, now: Files, vocabulary: Vocabulary): ExtractedRecord[] {
  const outputs = JSON.parse(readFileSync(join(directory, 'outputs.json'), 'utf8')) as { docs: { path: string }[]; runs: Attempt[][] };
  const docs = outputs.docs.map(({ path }) => ({ path, text: now[path] ?? '' }));
  return merge(outputs.runs.map((attempts) => readDocuments(docs, attempts))).filter((m) => m.times >= STEADY).map(({ kind, label, name, type, of, definition, places }) => ({
    record: {
      source: 'documents', id: `documents:${kind}:${label}${kind === 'synonym' ? `:${of[0]}` : ''}`, kind, label, name, type, of, definition,
      places: places.map(({ doc, quote }) => { const { path, text } = docs[doc - 1]!; return { file: path, line: lineOf(text, quote), quote }; }),
    } satisfies DocumentRecord,
    isKnown: findTerms(vocabulary, label).length > 0,
  }));
}

/** 看变没变只比这些。数据的条数、照别的候选起的默认名字、模型每次不同的措辞，都不算。 */
function essenceOf(c: CandidateRecord): unknown {
  if (c.source === 'documents') return [c.kind, c.label, c.of[0] ?? null];
  if (c.source === 'rules') return c.kind === 'segment' ? keyOf(c.when) : shapeOf(c.compute);
  switch (c.kind) {
    case 'class': return [c.table];
    case 'property': return [c.table, c.column, c.type, c.required];
    case 'relation': return [c.table, c.column, c.toTable];
    case 'subclass': return [c.table, c.column, c.code];
    case 'inverse': return [c.table, c.column];
    case 'derived': return [c.table, c.column, c.by];
  }
}
export const fingerprintOf = (c: CandidateRecord): string => createHash('sha256').update(JSON.stringify([c.source, c.kind, essenceOf(c)])).digest('hex');
