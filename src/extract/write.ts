// 写进文件：先拼出改完的样子，核对过了才真的写。约定见实施计划第 16 节的 M7“采纳以后”。
import { createHash } from 'node:crypto';
import { renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { compileActions } from '../actions/compile.ts';
import type { WritePlan } from '../api.ts';
import type { Stack } from '../engine/processes.ts';
import { semanticsOf, workingDocs, workingFiles, type Files } from '../engine/release.ts';
import { aligned } from '../line-diff.ts';
import { lostQuotes } from '../quality/quotes.ts';
import { compileRules } from '../rules/compile.ts';
import { generate } from '../rules/generate.ts';
import { parseRules, RuleProblems } from '../rules/load.ts';
import type { Semantics } from '../semantic/semantics.ts';
import { compose, type Choice, type Composed } from './adopt.ts';

// ---------- 核对 ----------

/** 比之前去掉先后：查出来的同义词和上下级没有固定的先后。 */
const flat = (part: unknown): string => JSON.stringify(part, (_key, value: unknown) => {
  if (Array.isArray(value)) return value.toSorted();
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries([...(value instanceof Map ? value : Object.entries(value))].sort(([a], [b]) => (a < b ? -1 : 1)));
});
/** 本体里的每一样，和它读出来的样子。 */
const itemsIn = ({ vocabulary: { classes, properties, enumValues }, constraints, bindings, campaigns, policies }: Semantics): Map<string, string> => new Map([
  ...[...classes.values()].map((c) => [`类 ${c.label}（${c.name}）`, flat(c)] as const),
  ...[...properties.values()].map((p) => [`属性 ${p.label}（${p.name}）`, flat(p)] as const),
  ...enumValues.map((e) => [`${e.property} 的取值 ${e.code}`, flat(e)] as const),
  ...constraints.map((c) => [`${c.class}.${c.property} 的约束`, flat(c)] as const),
  ...bindings.map((b) => [`${b.table} 的绑定`, flat(b)] as const),
  ...campaigns.map((c) => [`活动 ${c.label}`, flat(c)] as const),
  ...policies.map((p) => [`策略 ${p.label}`, flat(p)] as const),
]);

/** 加完以后应当读出来的样子。 */
function expected(before: Semantics, { declared, bindings, synonyms }: Composed): Semantics {
  const after = structuredClone(before);
  const { classes, properties } = after.vocabulary;
  for (const d of declared) {
    const term = { name: d.name, label: d.label, synonyms: [], comment: d.comment };
    if (d.kind === 'class') {
      const parent = d.parent === null ? undefined : classes.get(d.parent);
      const ancestors = [d.name, ...parent?.ancestors ?? []];
      classes.set(d.name, { ...term, unit: null, ancestors, descendants: [], definedIn: d.definedIn, disclosure: parent?.disclosure ?? null, dealsIn: [] });
      for (const name of ancestors) classes.get(name)!.descendants.push(d.name);
    } else {
      const { kind, unit, domain, range, inverseOf, derived } = d;
      properties.set(d.name, { ...term, unit, kind, domain, range, inverseOf, derived, recordName: null });
    }
  }
  for (const { table, property, target } of bindings) {
    const own = after.bindings.find((b) => b.table === table)!;
    if ('column' in target) own.columns.set(property, target.column);
    else own.links.set(property, target.template);
  }
  for (const { name, phrase } of synonyms) (classes.get(name) ?? properties.get(name))!.synonyms.push(phrase);
  return after;
}

/** 读出来的和应当的不一样的地方。 */
function differences(wanted: Semantics, found: Semantics): string[] {
  const [a, b] = [itemsIn(wanted), itemsIn(found)];
  return [
    ...[...a].flatMap(([item, text]) => (!b.has(item) ? [`${item}读不出来`] : b.get(item) !== text ? [`${item}读出来的和要写的不一样`] : [])),
    ...[...b.keys()].filter((item) => !a.has(item)).map((item) => `多出了${item}`),
  ];
}

/** 文件里的问题一处一行，和存发布时报的一样。不是文件的问题就照旧抛出。 */
function problemsIn(e: unknown): string[] {
  if (e instanceof RuleProblems) return e.message.split('\n');
  // Turtle 写错了，Fuseki 起不来，错在哪一行只在它的日志里
  const log = e instanceof Error ? e.message : '';
  const wrong = /ERROR \[line: (\d+), col: \d+\s*\] (.+)/.exec(log);
  if (!wrong) throw e;
  const file = [...log.slice(0, wrong.index).matchAll(/load file: .*\/(ontology\/\w+\.ttl)/g)].at(-1)?.[1];
  return [`${file}:${wrong[1]}  ${wrong[2]}`];
}

/** 改完的能不能编译，原来的东西有没有变。没有问题返回空。 */
async function check(stack: Stack, before: Files, composed: Composed, docs: Files, asOf: string): Promise<string[]> {
  if (composed.problems.length > 0) return composed.problems;
  const queriesOf = (files: Files, semantics: Semantics, forRelease: boolean) =>
    generate(compileRules(parseRules(files, { forRelease }), semantics, forRelease ? docs : undefined), semantics.vocabulary.enumValues, asOf).files;
  try {
    const [was, is] = [await semanticsOf(stack, before), await semanticsOf(stack, composed.files)];
    const queries = { before: queriesOf(before, was, false), after: queriesOf(composed.files, is, true) };
    compileActions(composed.files, is); // 动作也照本体检查，编译不了的存不了发布
    const changed = [...new Set([...Object.keys(queries.before), ...Object.keys(queries.after)])]
      .filter((name) => name.endsWith('.rq') && queries.before[name] !== queries.after[name]);
    const lost = lostQuotes(composed.files, docs).map(({ file, line, message }) => `${file}:${line}  ${message}`);
    return [...lost, ...differences(expected(was, composed), is), ...changed.map((name) => `${name} 和原来的不同，圈到的人可能会变`)];
  } catch (e) {
    return problemsIn(e);
  }
}

// ---------- 计划 ----------

/** 连着的几行算一处。line 是改完的文件里从第几行起，从 1 数起。 */
export function hunksOf(before: string, after: string): WritePlan['files'][number]['hunks'] {
  const linesOf = (text: string) => (text === '' ? [] : text.replace(/\n$/, '').split('\n').map((line) => ({ text: line })));
  const hunks: WritePlan['files'][number]['hunks'] = [];
  let [line, isOpen] = [1, false];
  for (const { mark, line: { text } } of aligned(linesOf(before), linesOf(after))) {
    if (mark !== 'same' && !isOpen) hunks.push({ line, removed: [], added: [] });
    isOpen = mark !== 'same';
    if (mark === 'gone') hunks.at(-1)!.removed.push(text);
    else line++;
    if (mark === 'come') hunks.at(-1)!.added.push(text);
  }
  return hunks;
}

/** 每个文件改了哪几处。 */
const filesChanged = (before: Files, after: Files): WritePlan['files'] =>
  Object.entries(after).filter(([file, text]) => before[file] !== text).map(([file, text]) => ({ file, hunks: hunksOf(before[file] ?? '', text) }));

/** 单看这一条会写哪几行，排在别的都写了以后。只拼不核对。 */
export function linesFor(files: Files, others: Choice[], choice: Choice): WritePlan['files'] {
  return filesChanged(compose(files, others).files, compose(files, [...others, choice]).files);
}

/** 写完还要人做的。 */
function chores(changed: string[]): string[] {
  const functions = changed.filter((file) => file.startsWith('functions/'));
  return [
    ...(changed.some((file) => file.startsWith('ontology/')) ? [
      '更新单元测试的快照：pnpm exec vitest run -u --project integration semantic',
      '起草时给模型看的词汇变了，重跑 pnpm eval:draft。要调用模型，要花钱',
    ] : []),
    ...(functions.length > 0 ? [`参数能填的范围是照口径里现有的数写的，要放宽就改 ${functions.join('、')}`] : []),
  ];
}

const hashOf = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
/** 会读到的文件现在的样子。 */
export const stateOf = (root: string): string => hashOf([workingFiles(root), workingDocs(root)]);

export type Prepared = { plan: WritePlan; /** 要写的文件，和写完的全文。 */ changed: Files; /** 照着算的文件是什么样子，写之前再看一眼。 */ basis: string };

export async function prepare(stack: Stack, root: string, choices: Choice[], asOf: string): Promise<Prepared> {
  const [before, docs, basis] = [workingFiles(root), workingDocs(root), stateOf(root)];
  let composed: Composed;
  try {
    composed = compose(before, choices);
  } catch (e) {
    composed = { files: before, declared: [], bindings: [], synonyms: [], problems: problemsIn(e) }; // 客群要对着现有的函数写，函数文件改到一半就写不成
  }
  const changed = Object.fromEntries(Object.entries(composed.files).filter(([file, text]) => before[file] !== text));
  const problems = await check(stack, before, composed, docs, asOf);
  return {
    changed, basis,
    plan: {
      ids: choices.map((c) => c.id), problems, after: chores(Object.keys(changed)), token: hashOf([basis, changed]),
      files: filesChanged(before, changed),
    },
  };
}

/** 全部先写成同一个目录里的临时文件，再一起改名。写到一半出错的，改过名的换回原样。 */
export function replaceFiles(root: string, changed: Files): void {
  const before = workingFiles(root);
  const temporary = (file: string) => join(root, dirname(file), `.${basename(file)}.writing`);
  const files = Object.keys(changed);
  const renamed: string[] = [];
  try {
    for (const file of files) writeFileSync(temporary(file), changed[file]!);
    for (const file of files) {
      renameSync(temporary(file), join(root, file));
      renamed.push(file);
    }
  } catch (e) {
    for (const file of renamed) {
      if (before[file] === undefined) rmSync(join(root, file));
      else writeFileSync(join(root, file), before[file]);
    }
    throw e;
  } finally {
    for (const file of files) rmSync(temporary(file), { force: true });
  }
}
