// 写进文件：先拼出改完的样子，核对过了才真的写。约定见实施计划第 16 节的 M7“采纳以后”。
import { createHash } from 'node:crypto';
import { renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { compileActions } from '../actions/compile.ts';
import type { WritePlan } from '../api.ts';
import type { Stack } from '../engine/processes.ts';
import { semanticsOf, workingDocs, workingFiles, type Files } from '../engine/release.ts';
import { lostQuotes } from '../quality/quotes.ts';
import { compileRules } from '../rules/compile.ts';
import { generate } from '../rules/generate.ts';
import { parseRules, RuleProblems } from '../rules/load.ts';
import type { Semantics } from '../semantic/semantics.ts';
import { compose, type Choice, type Composed } from './adopt.ts';
import { readTerm } from './edit-text.ts';
import { hunksOf } from './hunks.ts';
import { BANK, lineage, readStatements } from './ontology-text.ts';
import { movesPeople, pendingOf, withChanges, type StoredChange } from './pending.ts';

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

/** 填表改的几条应当读出来的样子。files 是改完、还没有加候选的文件。 */
function edited(before: Semantics, files: Files, changes: StoredChange[]): Semantics {
  const after = structuredClone(before);
  const { classes, properties, enumValues } = after.vocabulary;
  for (const { target, pieces } of changes) {
    const fields = readTerm(files, target);
    if (fields === null) { // 函数和客群的原文不在本体里，挪门槛时只带上那个客群的说明
      for (const { file, name } of pieces) if (file === BANK) classes.get(name!)!.comment = readTerm(files, name!)!.comment;
      continue;
    }
    const { label, synonyms, comment, unit, derivation, limits } = fields;
    const term = { label, synonyms, comment };
    for (const value of enumValues) if (value.name === target) Object.assign(value, term);
    const known = classes.get(target) ?? properties.get(target);
    if (known) Object.assign(known, term, unit === undefined ? {} : { unit });
    const property = properties.get(target);
    if (property?.derived && derivation) property.derived.by = derivation;
    const limit = limits && after.constraints.find((c) => c.property === target && c.class === property!.domain);
    if (limit) Object.assign(limit, { required: limits.required }, limits.range ?? {});
  }
  // 换了上级，上下几级、披露语、活动继承的策略都跟着变
  const statements = readStatements(files[BANK]!);
  const disclosures = new Map(statements.map((s) => [s.name, s.disclosure]));
  for (const c of classes.values()) {
    c.ancestors = lineage(statements, c.name);
    c.disclosure = c.ancestors.map((name) => disclosures.get(name)).find((d) => typeof d === 'string') ?? null;
  }
  for (const c of classes.values()) c.descendants = [...classes.values()].filter((other) => other.ancestors.includes(c.name)).map((other) => other.name);
  for (const c of after.campaigns) c.policies = after.policies.filter((p) => classes.get(c.class)!.ancestors.includes(p.appliesTo));
  return after;
}

/** 再加上候选以后应当读出来的样子。 */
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

type Checked = { problems: string[]; /** 查询会变的活动。 */ affected: string[] };

/** 等着写的都落上去以后的文件。changed 是落上了改动、还没有加候选的。 */
type Applied = { composed: Composed; changed: Files; changes: StoredChange[] };

/** 改完的能不能编译，不该变的有没有变。quiet 是只落上不该影响圈客的那些，和全部落上的一样时是空的。 */
async function check(stack: Stack, before: Files, { composed, changed, changes }: Applied, quiet: Files | null, docs: Files, asOf: string): Promise<Checked> {
  if (composed.problems.length > 0) return { problems: composed.problems, affected: [] };
  const queriesOf = (files: Files, semantics: Semantics, forRelease: boolean) =>
    generate(compileRules(parseRules(files, { forRelease }), semantics, forRelease ? docs : undefined), semantics.vocabulary.enumValues, asOf).files;
  const bare = (query = '') => query.replace(/^\s*#.*\n/gm, ''); // 注释里写着中文名，改了说法就跟着变，圈的还是同一批人
  const different = (a: Files, b: Files) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((name) => name.endsWith('.rq') && bare(a[name]) !== bare(b[name]));
  try {
    const [was, is] = [await semanticsOf(stack, before), await semanticsOf(stack, composed.files)];
    const queries = { before: queriesOf(before, was, false), after: queriesOf(composed.files, is, true) };
    compileActions(composed.files, is); // 动作也照本体检查，编译不了的存不了发布
    const middle = quiet === null ? queries.after : queriesOf(quiet, await semanticsOf(stack, quiet), false);
    const moved = new Set(different(middle, queries.after).map((name) => name.split('.')[0]));
    const lost = lostQuotes(composed.files, docs).map(({ file, line, message }) => `${file}:${line}  ${message}`);
    return {
      problems: [
        ...lost, ...differences(expected(edited(was, changed, changes), composed), is),
        ...different(queries.before, middle).map((name) => `${name} 和原来的不同，圈到的人可能会变`),
      ],
      affected: is.campaigns.filter((c) => moved.has(c.name)).map((c) => c.label),
    };
  } catch (e) {
    return { problems: problemsIn(e), affected: [] };
  }
}

// ---------- 计划 ----------

/** 每个文件改了哪几处。 */
const filesChanged = (before: Files, after: Files): WritePlan['files'] =>
  Object.entries(after).filter(([file, text]) => before[file] !== text).map(([file, text]) => ({ file, hunks: hunksOf(before[file] ?? '', text) }));

/** 单看这一条会写哪几行，排在别的都写了以后。只拼不核对。 */
export function linesFor(files: Files, others: Choice[], choice: Choice): WritePlan['files'] {
  return filesChanged(compose(files, others).files, compose(files, [...others, choice]).files);
}

/** 写完还要人做的。added 是新加的文件。 */
function chores(changed: string[], added: string[], affected: string[]): string[] {
  const functions = added.filter((file) => file.startsWith('functions/'));
  return [
    ...(affected.length > 0 ? ['圈到的人可能变了，在发布页看人数，同步改 test/oracle.ts'] : []),
    ...(changed.some((file) => file.startsWith('ontology/')) ? ['更新单元测试的快照：pnpm exec vitest run -u --project integration semantic'] : []),
    ...(changed.includes(BANK) ? ['起草时给模型看的词汇变了，重跑 pnpm eval:draft。要调用模型，要花钱'] : []),
    ...(functions.length > 0 ? [`参数能填的范围是照口径里现有的数写的，要放宽就改 ${functions.join('、')}`] : []),
  ];
}

export const hashOf = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
/** 会读到的文件现在的样子。 */
export const stateOf = (root: string): string => hashOf([workingFiles(root), workingDocs(root)]);

export type Prepared = { plan: WritePlan; /** 要写的文件，和写完的全文。 */ changed: Files; /** 照着算的文件是什么样子，写之前再看一眼。 */ basis: string };

export async function prepare(stack: Stack, root: string, choices: Choice[], waiting: StoredChange[], asOf: string): Promise<Prepared> {
  const [before, docs, basis] = [workingFiles(root), workingDocs(root), stateOf(root)];
  /** 先改已有的，再加候选：候选可能是加给改过的那一条的同义词。 */
  function apply(changes: StoredChange[]): Applied {
    const { files } = withChanges(before, changes);
    try {
      return { composed: compose(files, choices), changed: files, changes };
    } catch (e) {
      return { composed: { files: before, declared: [], bindings: [], synonyms: [], problems: problemsIn(e) }, changed: files, changes }; // 客群要对着现有的函数写，函数文件改到一半就写不成
    }
  }
  const { done, stale } = withChanges(before, waiting);
  const still = done.filter((c) => !movesPeople(before, c));
  const all = apply(done);
  const { files } = all.composed;
  const changed = Object.fromEntries(Object.entries(files).filter(([file, text]) => before[file] !== text));
  const names = Object.keys(changed);
  const { problems, affected } = await check(stack, before, all, still.length === done.length ? null : apply(still).composed.files, docs, asOf);
  const [ids, changes] = [choices.map((c) => c.id), done.map((c) => c.target)];
  return {
    changed, basis,
    plan: {
      ids, changes, skipped: stale.map((c) => pendingOf(c, before).title), affected, problems,
      after: chores(names, names.filter((file) => before[file] === undefined), affected), token: hashOf([basis, changed, ids, changes]),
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
