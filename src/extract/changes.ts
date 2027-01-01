// 在页面上改定义：打开一条，边改边检查，存成待写的改动，和候选一起写进文件；或者看过会写的几行就直接写。写见 write.ts。约定见实施计划第 16 节的“在页面上改定义”。
import type { Client, Pool } from 'pg';
import { parse } from 'yaml';
import type { CheckedDefinition, Editable, NewDefinition, RefusedFiles, TermFields, WritePlan, WrittenFiles } from '../api.ts';
import { ROOT } from '../config.ts';
import { devStack } from '../engine/processes.ts';
import { releasedFiles, semanticsOf, workingDocs, workingFiles, type Files } from '../engine/release.ts';
import { gateOf, pathOfGate, reword } from '../platform/gate.ts';
import { Rejected } from '../rejected.ts';
import { compileRules, type Compiled } from '../rules/compile.ts';
import { parseRules, RuleProblems, type Problem } from '../rules/load.ts';
import type { EnumTerm } from '../semantic/vocabulary.ts';
import { replaceAt } from './adopt.ts';
import { deskOn } from './desk.ts';
import { readTerm, replaced, rewriteTerm, textOf, type Piece } from './edit-text.ts';
import { hunksOf } from './hunks.ts';
import { BANK, lineage, MAPPING, readMaps, readStatements, SHAPES } from './ontology-text.ts';
import { isSource, markWritten, nameOf, pendingOf, storedChanges, titleOf, withChanges } from './pending.ts';
import { hashOf, prepare, replaceFiles, stateOf } from './write.ts';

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
    const answer = (pieces: Piece[], problems: RefusedFiles['problems'] = []) =>
      ({ refused: null, files: linesOf(files, pieces), problems, pieces, token: hashOf([stateOf(root), target, pieces]) });
    const refuse = (refused: string, problems: RefusedFiles['problems'] = [], pieces: Piece[] = []) => ({ ...answer(pieces, problems), refused, pieces: [] });
    if (isSource(target) === 'fields' in next) throw new Rejected(400, '函数和客群改原文，别的填表');
    if ('fields' in next) {
      const flaw = flawIn(others, target, readTerm(files, target)!, next.fields);
      if (flaw !== null) return refuse(flaw);
      const pieces = rewriteTerm(files, target, next.fields);
      return pieces.length === 0 ? refuse('和文件里的一样') : answer(pieces);
    }
    const [was, released] = [files[target]!, (await releasedFiles(client))[target]];
    if ('gate' in next) {
      const moved = await gateMoved(files, target, next.gate);
      if ('refused' in moved) return refuse(moved.refused, moved.problems);
      const now = versioned(target, moved.text, released);
      const problems = await problemsWith({ ...others, [target]: now }); // 说明换了一个数，不影响编译，不为它多起一次 Fuseki
      const pieces = [{ file: target, name: null, was, now }, ...moved.comment];
      return problems.some((p) => p.file === target) ? refuse('这个数用不了', problems, pieces) : answer(pieces, problems);
    }
    const now = versioned(target, `${next.text.replaceAll('\r\n', '\n').trimEnd()}\n`, released);
    if (now === was) return refuse('和文件里的一样');
    const pieces = [{ file: target, name: null, was, now }];
    if (NAMED.exec(now)?.[1] !== NAMED.exec(was)?.[1]) {
      const line = now.split('\n').findIndex((text) => /^(function|segment):/.test(text)) + 1;
      return refuse('英文名不能改', [{ file: target, line: line || null, at: '', message: '英文名到处在引用，不能在这里改' }], pieces);
    }
    const problems = await problemsWith({ ...others, [target]: now });
    return problems.some((p) => p.file === target) ? refuse('原文有写错的地方', problems, pieces) : answer(pieces, problems);
  }

  /** 口径里只换那一个数；本体的说明里正好说到它一次的，跟着换。 */
  async function gateMoved(files: Files, target: string, value: number): Promise<{ text: string; comment: Piece[] } | { refused: string; problems: Problem[] }> {
    if (!target.startsWith('rules/segments/')) throw new Rejected(400, '只有客群能挪门槛');
    const compiled = await compiledOf(files);
    if (!('segments' in compiled)) return { refused: '文件里的口径编译不了，先改好', problems: compiled.problems };
    const name = nameOf(files, target);
    const { definition } = compiled.segments.find((s) => s.segment.name === name)!;
    const gate = gateOf(definition, compiled.enumValues);
    if (gate === null) return { refused: '这个客群不是挪一个数就能改的，改原文', problems: [] };
    if (!Number.isFinite(value) || value <= 0) return { refused: '门槛要写大于 0 的数', problems: [] };
    if (value === gate.value) return { refused: '和文件里的一样', problems: [] };
    const fields = readTerm(files, name)!;
    const comment = fields.comment === null ? null : reword(fields.comment, gate, value);
    return { text: replaceAt(files[target]!, pathOfGate(files[target]!, definition), String(value)), comment: comment === null ? [] : rewriteTerm(files, name, { ...fields, comment }) };
  }
  /** 和存发布时一样地解析、编译。编译不了的说出错在哪里。 */
  async function compiledOf(files: Files): Promise<(Pick<Compiled, 'segments'> & { enumValues: EnumTerm[] }) | { problems: Problem[] }> {
    try {
      const rules = parseRules(files, { forRelease: true });
      const semantics = await semanticsOf(stack, files);
      return { segments: compileRules(rules, semantics, workingDocs(root)).segments, enumValues: semantics.vocabulary.enumValues };
    } catch (e) {
      if (e instanceof RuleProblems) return { problems: e.problems };
      throw e;
    }
  }
  async function problemsWith(files: Files): Promise<Problem[]> {
    const compiled = await compiledOf(files);
    return 'problems' in compiled ? compiled.problems : [];
  }

  /** 一样东西只存一条待写的，以后存的为准。 */
  async function store(client: Client, target: string, pieces: Piece[], operatorId: string): Promise<void> {
    await client.query('DELETE FROM app.change WHERE target = $1 AND written_at IS NULL', [target]);
    await client.query('INSERT INTO app.change (target, pieces, changed_by) VALUES ($1, $2, $3)', [target, JSON.stringify(pieces), operatorId]);
  }
  const whyNot = (target: string, refused: string, problems: Problem[]) =>
    [refused, ...problems.filter((p) => p.file === target).map((p) => `${p.line === null ? '' : `第 ${p.line} 行 `}${p.message}`)].join('\n');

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
          if (refused !== null) throw new Rejected(400, whyNot(target, refused, problems));
          await store(client, target, pieces, operatorId);
        } else {
          const { rowCount } = await client.query('DELETE FROM app.change WHERE target = $1 AND written_at IS NULL', [target]);
          if (rowCount === 0) throw new Rejected(404, '没有等着写的改动');
        }
      });
      // 撤回一条文件里已经没有的，就没有可看的了
      return open(target).catch((e: unknown) => { if (next === null && e instanceof Rejected) return null; throw e; });
    },

    /** 看过会写的几行，直接写进文件，不和抽取页上等着的一起。 */
    write: (target: string, operatorId: string, next: NewDefinition, token: string): Promise<WrittenFiles> => alone(operatorId, async (client) => {
      const { asOf } = await running(client);
      const { pieces, refused, problems, ...checked } = await examine(client, target, next, await load(client, target));
      if (checked.token !== token) throw new Rejected(409, '看过以后，文件又变了，没有写。重新看一遍');
      if (refused !== null) throw new Rejected(400, whyNot(target, refused, problems));
      await store(client, target, pieces, operatorId);
      const own = (await storedChanges(client)).filter((c) => c.target === target);
      const { plan, changed, basis } = await prepare(stack, root, [], own, asOf);
      if (plan.problems.length > 0) throw new Rejected(409, `核对没有通过，没有写：\n${plan.problems.join('\n')}`);
      await markWritten(client, plan.changes);
      if (stateOf(root) !== basis) throw new Rejected(409, '核对的时候文件又变了，没有写。重新看一遍');
      replaceFiles(root, changed);
      return { files: Object.keys(changed) };
    }),
  };
}

/** 照文件里的行号说改了哪几行。 */
function linesOf(files: Files, pieces: Piece[]): WritePlan['files'] {
  const after = pieces.reduce(replaced, files);
  return [...new Set(pieces.map((p) => p.file))].map((file) => ({ file, hunks: hunksOf(files[file]!, after[file]!) }));
}
