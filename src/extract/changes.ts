// 在页面上改定义：打开一条，边改边检查，存成待写的改动。写进文件和候选一起，见 write.ts。约定见实施计划第 16 节的“在页面上改定义”。
import type { Client, Pool } from 'pg';
import { parse } from 'yaml';
import type { CheckedDefinition, Editable, NewDefinition, PendingChange, RefusedFiles, TermFields, WritePlan } from '../api.ts';
import { ROOT } from '../config.ts';
import { devStack } from '../engine/processes.ts';
import { releasedFiles, semanticsOf, workingDocs, workingFiles, type Files } from '../engine/release.ts';
import { Rejected } from '../rejected.ts';
import { compileRules } from '../rules/compile.ts';
import { parseRules, RuleProblems } from '../rules/load.ts';
import { deskOn } from './desk.ts';
import { readTerm, replaced, rewriteTerm, textOf, type Piece } from './edit-text.ts';
import { hunksOf } from './hunks.ts';
import { BANK, lineage, MAPPING, readMaps, readStatements, SHAPES } from './ontology-text.ts';

export type StoredChange = { id: number; target: string; pieces: Piece[]; by: string; at: Date };

// ---------- 存着的 ----------

/** 等着写的，先改的在前。 */
export async function storedChanges(client: Client): Promise<StoredChange[]> {
  const { rows } = await client.query<StoredChange>(
    `SELECT c.change_id AS id, c.target, c.pieces, o.name AS by, c.changed_at AS at
     FROM app.change c JOIN app.operator o ON o.operator_id = c.changed_by WHERE c.written_at IS NULL ORDER BY c.change_id`);
  return rows;
}
export async function markWritten(client: Client, targets: string[]): Promise<void> {
  await client.query('UPDATE app.change SET written_at = now() WHERE written_at IS NULL AND target = ANY($1)', [targets]);
}

/** 函数和客群直接改原文，别的填表。 */
const isSource = (target: string) => /^(functions|rules\/segments)\/\w+\.yaml$/.test(target);

/** 口径文件是哪个客群、哪个函数的。 */
const nameOf = (files: Files, target: string): string =>
  (!isSource(target) ? target : readStatements(files[BANK]!).find((s) => s.definedIn === target)?.name ?? target.replace(/^.*\/|\.yaml$/g, ''));

/** 这一条叫什么。函数照它的标签，客群照本体里的中文名。 */
function titleOf(files: Files, target: string): string {
  if (!isSource(target)) return readTerm(files, target)?.label ?? target;
  if (target.startsWith('functions/')) return /^label: *(.+)$/m.exec(files[target] ?? '')?.[1]?.replace(/ *\{\w+\} */g, ' N ').trim() ?? target;
  return `${readStatements(files[BANK]!).find((s) => s.definedIn === target)?.label ?? target}的口径`;
}

const isStale = (files: Files, { pieces }: StoredChange) => pieces.some((p) => textOf(files, p.file, p.name) !== p.was);
export const pendingOf = (change: StoredChange, files: Files): PendingChange =>
  ({ target: change.target, name: nameOf(files, change.target), title: titleOf(files, change.target), by: change.by, at: change.at.toISOString(), stale: isStale(files, change) });

/** 把改动落到文件上。原文对不上的不动，另外列出来。 */
export function withChanges(files: Files, changes: StoredChange[]): { files: Files; done: StoredChange[]; stale: StoredChange[] } {
  const [stale, done] = [changes.filter((c) => isStale(files, c)), changes.filter((c) => !isStale(files, c))];
  return { files: done.flatMap((c) => c.pieces).reduce(replaced, files), done, stale };
}

/** 改了会圈到不同的人：函数、客群、类的上级、日期的换算。别的只改说法和数据检查。 */
export function movesPeople(before: Files, { target, pieces }: StoredChange): boolean {
  if (isSource(target)) return true;
  const [was, now] = [readTerm(before, target)!, readTerm(pieces.reduce(replaced, before), target)!];
  return was.parent !== now.parent || was.derivation !== now.derivation;
}

// ---------- 填表的 ----------

/** 能选作上级的：同一棵树里的，不能是自己和自己的下级，也不能是客群。还没有上级的，哪一棵都能挂。 */
function parentsFor(files: Files, name: string): Editable['parents'] {
  const all = readStatements(files[BANK]!);
  const own = all.find((s) => s.name === name)!;
  if (own.kind !== 'class' || own.definedIn !== null) return [];
  // 自己有一张表的，换了上级，整张表的记录都会跟着归过去
  if (own.parent === null && readMaps(files[MAPPING]!).some((m) => m.class === name)) return [];
  const root = lineage(all, name).at(-1)!;
  return all.filter((s) => {
    const above = lineage(all, s.name);
    return s.kind === 'class' && s.definedIn === null && !above.includes(name) && (own.parent === null || above.includes(root));
  }).map((s) => ({ name: s.name, label: s.label }));
}

/** 为什么不能这样填。能的返回空。 */
function flawIn(files: Files, name: string, was: TermFields, next: TermFields): string | null {
  const keys = (fields: TermFields) => Object.keys(fields).sort().join();
  if (keys(was) !== keys(next) || (was.limits?.range === null) !== (next.limits?.range === null)) return '这一条能改的项和填的对不上，重新打开再改';
  if (next.label === '') return '没有写中文名';
  if (next.synonyms.includes(next.label)) return `同义词里不用再写“${next.label}”`;
  if (new Set(next.synonyms).size < next.synonyms.length) return '同义词写重了';
  if (next.parent !== was.parent && !parentsFor(files, name).some((p) => p.name === next.parent)) return '不能挂在这个上级下面';
  if (next.limits?.range) {
    const { min, max } = next.limits.range;
    if (min !== null && max !== null && min > max) return '最小值大于最大值';
    const isInteger = readStatements(files[BANK]!).find((s) => s.name === name)!.range === 'xsd:integer';
    if (isInteger && [min, max].some((n) => n !== null && !Number.isInteger(n))) return '最小和最大要写整数';
  }
  return null;
}

// ---------- 直接改原文的 ----------

const NAMED = /^(?:function|segment): *(\w+)/m;
/** 客群的条件和正在运行的不同，版本号就比它大一。写在原文里的版本号不算数。 */
function versioned(target: string, text: string, released: string | undefined): string {
  if (!target.startsWith('rules/segments/') || released === undefined) return text;
  try {
    const [was, now] = [parse(released) as { version: number; when: unknown }, parse(text) as { when: unknown }];
    const version = JSON.stringify(was.when) === JSON.stringify(now.when) ? was.version : was.version + 1;
    return text.replace(/^version:.*$/m, `version: ${version}`);
  } catch {
    return text; // YAML 写错了，检查时会说在哪一行
  }
}

/** root 是哪个工作目录，测试时换成临时的。 */
export function changing(pool: Pool, stack = devStack, root = ROOT) {
  const { readOnly, connected, alone, running } = deskOn(pool, stack);

  /** 打开的这一条，和落上了别的待写改动的文件。 */
  async function load(client: Client, target: string) {
    const [files, changes] = [workingFiles(root), await storedChanges(client)];
    const isKnown = isSource(target) ? files[target] !== undefined : readTerm(files, target) !== null;
    if (!isKnown) throw new Rejected(404, '工作目录的文件里没有这一条，或者它不能在页面上改');
    return { files, own: changes.find((c) => c.target === target) ?? null, others: withChanges(files, changes.filter((c) => c.target !== target)).files };
  }
  type Loaded = Awaited<ReturnType<typeof load>>;

  /** 这样改要动哪几处，有什么问题。 */
  async function examine(client: Client, target: string, next: NewDefinition, { files, others }: Loaded): Promise<CheckedDefinition & { pieces: Piece[] }> {
    const refuse = (refused: string, problems: RefusedFiles['problems'] = [], pieces: Piece[] = []) => ({ refused, files: linesOf(files, pieces), problems, pieces: [] });
    if (isSource(target) !== 'text' in next) throw new Rejected(400, '函数和客群改原文，别的填表');
    if ('fields' in next) {
      const flaw = flawIn(others, target, readTerm(files, target)!, next.fields);
      if (flaw !== null) return refuse(flaw);
      const pieces = rewriteTerm(files, target, next.fields);
      if (pieces.length === 0) return refuse('和文件里的一样');
      return { refused: null, files: linesOf(files, pieces), problems: [], pieces };
    }
    const was = files[target]!;
    const now = versioned(target, `${next.text.replaceAll('\r\n', '\n').trimEnd()}\n`, (await releasedFiles(client))[target]);
    if (now === was) return refuse('和文件里的一样');
    const pieces = [{ file: target, name: null, was, now }];
    if (NAMED.exec(now)?.[1] !== NAMED.exec(was)?.[1]) {
      const line = now.split('\n').findIndex((text) => /^(function|segment):/.test(text)) + 1;
      return refuse('英文名不能改', [{ file: target, line: line || null, at: '', message: '英文名到处在引用，不能在这里改' }], pieces);
    }
    const problems = await problemsWith({ ...others, [target]: now });
    return problems.some((p) => p.file === target) ? refuse('原文有写错的地方', problems, pieces) : { refused: null, files: linesOf(files, pieces), problems, pieces };
  }
  /** 和存发布时一样地解析、编译。 */
  async function problemsWith(files: Files): Promise<RefusedFiles['problems']> {
    try {
      const rules = parseRules(files, { forRelease: true });
      compileRules(rules, await semanticsOf(stack, files), workingDocs(root));
      return [];
    } catch (e) {
      if (e instanceof RuleProblems) return e.problems;
      throw e;
    }
  }

  const open = (target: string): Promise<Editable> => connected(async (client) => {
    await running(client);
    const [{ files, own, others }, released] = [await load(client, target), await releasedFiles(client)];
    const change = own && pendingOf(own, files);
    const shown = own && !change!.stale ? own.pieces.reduce(replaced, files) : files; // 原文变过的，照现在的重新改
    const parts: [file: string, name: string | null][] = isSource(target) ? [[target, null]] : [[BANK, target], [SHAPES, `${readStatements(files[BANK]!).find((s) => s.name === target)!.domain}.${target}`]];
    return {
      target, title: titleOf(files, target), change, read_only: readOnly,
      definition: isSource(target) ? { text: shown[target]! } : { fields: readTerm(shown, target)! },
      parents: isSource(target) ? [] : parentsFor(others, target),
      drift: parts.flatMap(([file, name]) => {
        const [was, now] = [textOf(released, file, name) ?? '', textOf(files, file, name) ?? ''];
        return was === now ? [] : [{ file, hunks: hunksOf(was, now) }];
      }),
    };
  });

  return {
    open,
    check: (target: string, next: NewDefinition): Promise<CheckedDefinition> => connected(async (client) => {
      const { pieces: _, ...checked } = await examine(client, target, next, await load(client, target));
      return checked;
    }),
    /** next 是空的就是撤回。 */
    async save(target: string, operatorId: string, next: NewDefinition | null): Promise<Editable | null> {
      await alone(operatorId, async (client) => {
        if (next !== null) {
          const { refused, problems, pieces } = await examine(client, target, next, await load(client, target));
          if (refused !== null) throw new Rejected(400, [refused, ...problems.filter((p) => p.file === target).map((p) => `${p.line === null ? '' : `第 ${p.line} 行 `}${p.message}`)].join('\n'));
          await client.query('DELETE FROM app.change WHERE target = $1 AND written_at IS NULL', [target]);
          await client.query('INSERT INTO app.change (target, pieces, changed_by) VALUES ($1, $2, $3)', [target, JSON.stringify(pieces), operatorId]);
        } else {
          const { rowCount } = await client.query('DELETE FROM app.change WHERE target = $1 AND written_at IS NULL', [target]);
          if (rowCount === 0) throw new Rejected(404, '没有等着写的改动');
        }
      });
      // 撤回一条文件里已经没有的，就没有可看的了
      return open(target).catch((e: unknown) => { if (next === null && e instanceof Rejected) return null; throw e; });
    },
  };
}

/** 照文件里的行号说改了哪几行。 */
function linesOf(files: Files, pieces: Piece[]): WritePlan['files'] {
  const after = pieces.reduce(replaced, files);
  return [...new Set(pieces.map((p) => p.file))].map((file) => ({ file, hunks: hunksOf(files[file]!, after[file]!) }));
}
