// 抽取页：候选逐条处置，再写进文件。约定见实施计划第 16 节的 M7。
import { escapeIdentifier, type Client, type Pool } from 'pg';
import type { Adoption, AdoptionPreview, CandidateSource, Disposal, Extracted, ReviewedCandidate, WritePlan, WrittenFiles } from '../api.ts';
import { ROOT } from '../config.ts';
import { devStack } from '../engine/processes.ts';
import { currentRun, workingDocs, workingFiles, type Files } from '../engine/release.ts';
import { Rejected } from '../rejected.ts';
import type { Derivation } from '../semantic/vocabulary.ts';
import { flawOfName, flawsOfFunction, functionOf, kindOf, namesIn, obstacle, phraseOf, type Choice } from './adopt.ts';
import type { CandidateRecord } from './candidate.ts';
import { extract } from './extract.ts';
import { BANK, lineage, MAPPING, readMaps, readStatements, type Statement, type TableMap } from './ontology-text.ts';
import { fromExtraction } from './records.ts';
import { dataOf, rulesOf, sourceOf } from './report.ts';
import { decide, LOCK, saveCandidates, storedCandidates, type Stored } from './store.ts';
import { linesFor, prepare, replaceFiles, stateOf } from './write.ts';

type Term = Extracted['terms'][number] & Pick<Statement, 'synonyms' | 'parent'>;
/** 判断一条候选要看的：工作目录里的文件，库里的候选。 */
type Known = {
  files: Files; rows: Stored[]; maps: TableMap[];
  /** 本体里的类、属性、关系，加上采纳了还没有写的。 */
  terms: Term[];
  /** 类名取自数据列的那几张表：哪个类的下级，列里有哪些取值。 */
  codes: { root: string; present: Set<string> }[];
};

const TERM_KINDS = { class: 'class', data: 'property', object: 'relation' } as const;
const ADOPTED_AS: Record<ReviewedCandidate['kind'], Term['kind'] | null> = {
  class: 'class', subclass: 'class', segment: 'class', property: 'property', derived: 'property', relation: 'relation', inverse: 'relation', function: null, synonym: null,
};
/** 采纳了还没有写的，采纳时填的是什么。别的返回空。 */
const waitingAs = ({ written, disposal }: Stored): Adoption | null => (!written && disposal?.status === 'adopted' ? disposal.adoption : null);

/** 本体里的，和采纳了还没有写的。 */
function termsOf(files: Files, rows: Stored[]): Term[] {
  const written = readStatements(files[BANK]!).flatMap(({ kind, name, label, synonyms, parent }) => (kind === 'other' ? [] : [{ name, label, synonyms, parent, kind: TERM_KINDS[kind] }]));
  const waiting = rows.flatMap((row): Term[] => {
    const [kind, adoption] = [ADOPTED_AS[kindOf(row.content)], waitingAs(row)];
    if (kind === null || adoption === null) return [];
    const { name, label, parent } = adoption;
    // 改过叫法的，文档里别的候选提到它时用的还是原来的
    return [{ name, label, synonyms: [phraseOf(row.content) ?? label], parent, kind }];
  });
  return [...written, ...waiting];
}

/** 文档里说的 of 是本体里的哪一条：表名、表名.列名，或者中文名。 */
function mentioned(of: string, { maps, terms }: Known): Term | undefined {
  const [table, column] = of.split('.');
  const own = maps.find((m) => m.table === table);
  const name = own && (column === undefined || own.classColumn === column ? own.class : own.bound.find((b) => b.column === column)?.property);
  return terms.find((t) => (name === undefined ? t.label === of || t.synonyms.includes(of) : t.name === name));
}

const SPANS: Record<Derivation, string> = { daysSince: '天数', daysUntil: '天数', monthsSince: '整月数', yearsSince: '年数' };

/** 采纳时先填着的。抽取给不出中文名的留空，要人写。 */
function proposedOf(c: CandidateRecord, known: Known): Adoption {
  if (c.source === 'documents') {
    const of = c.of[0] === undefined ? undefined : mentioned(c.of[0], known);
    return { name: c.name ?? '', label: c.label, comment: c.definition, parent: of && (c.kind === 'synonym' || of.kind === 'class') ? of.name : null };
  }
  if (c.source === 'rules') {
    const [definition] = c.definition.split('。');
    return { name: c.name, label: c.kind === 'segment' ? `${definition}的客户` : '', comment: `${definition}。`, parent: null };
  }
  const own = known.maps.find((m) => m.table === c.table);
  const labelOf = (name: string | undefined) => known.terms.find((t) => t.name === name)?.label;
  const blank = { name: c.name, label: '', comment: null, parent: null };
  switch (c.kind) {
    case 'subclass': return { ...blank, parent: own?.class ?? null };
    case 'inverse': {
      const record = labelOf(own?.class);
      return { ...blank, label: record === undefined ? '' : `有${record}` };
    }
    case 'derived': {
      const day = labelOf(own?.bound.find((b) => b.column === c.column)?.property);
      return { ...blank, label: day === undefined ? '' : `距${day.replace(/日期?$/, '')}${SPANS[c.by]}` };
    }
    default: return blank;
  }
}

/** 类名取自数据列的，在它下面的类要数据里有这个取值才圈得到人。别的返回空。 */
const codesFor = (parent: string | null, { codes, terms }: Known) => codes.find(({ root }) => lineage(terms, parent).includes(root));

function review(row: Stored, known: Known): ReviewedCandidate {
  const { id, source, content: c, disposal, by, at, written } = row;
  const [kind, proposed] = [kindOf(c), proposedOf(c, known)];
  const { name, parent } = disposal?.status === 'adopted' ? disposal.adoption : proposed;
  const under = ADOPTED_AS[kind] === 'class' ? codesFor(parent, known) : undefined;
  const isUnbound = c.source === 'documents' && (kind === 'property' || kind === 'relation');
  const warnings = [
    ...(under && !under.present.has(name) ? ['数据里没有这个取值，条件会永远成立或者永远不成立'] : []),
    ...(isUnbound ? ['没有绑定到哪张表，没有数据'] : []),
    ...(c.source === 'documents' && c.of[0] !== undefined && parent === null ? [`文档里说的“${c.of[0]}”，本体里没有对得上的，要自己选`] : []),
  ];
  return {
    id, source, kind, proposed, warnings, blocked: obstacle(c, known.maps),
    definition: c.source !== 'documents' ? c.definition : c.kind === 'synonym' ? `“${c.label}”说的是“${c.of[0]}”` : c.definition ?? '',
    places: c.source === 'documents' ? c.places : c.source === 'rules' ? c.places.map(({ file, line }) => ({ file, line, quote: null })) : [{ file: sourceOf(c), line: null, quote: null }],
    data: c.source === 'documents' ? null : dataOf(c),
    rules: c.source !== 'documents' ? rulesOf(c.rules) : kind === 'synonym' ? '不影响口径，起草时多认得一个说法' : under ? '采纳以后能写' : '没有绑定到数据，口径里还用不了',
    ruling: disposal === null ? { status: 'pending' } : { ...disposal, by: by!, at: at!.toISOString(), written },
  };
}

/** 为什么不能这样采纳。能采纳的返回空。taken 是已经用掉的英文名。 */
function against(c: CandidateRecord, adoption: Adoption, known: Known, taken: Set<string>): string | null {
  const [kind, { files, maps, terms }] = [kindOf(c), known];
  if (kind === 'synonym') return '同义词只能合并或者驳回';
  const flaw = obstacle(c, maps) ?? flawOfName(c, adoption.name, files, taken);
  if (flaw !== null) return flaw;
  if (adoption.label === '') return '没有写中文名';
  const { parent } = adoption;
  const isChosen = c.source === 'documents' || kind === 'subclass';
  if (parent === null && isChosen && !(c.source === 'documents' && c.kind === 'class')) return kind === 'subclass' ? '没有选上级' : '没有选它属于哪个类';
  if (parent !== null && !isChosen) return '它属于哪个类是照表和口径定的，不用选';
  if (parent !== null && !terms.some((t) => t.kind === 'class' && t.name === parent)) return `本体里没有 ${parent} 这个类`;
  if (c.source === 'tables' && kind === 'subclass') {
    const { class: root } = maps.find((m) => m.table === c.table)!;
    if (!lineage(terms, parent).includes(root)) return `上级要是 ${root} 或者它的下级，绑定里 ${c.table} 的每一行都是 ${root}`;
  }
  if (c.source === 'rules' && c.kind === 'function') {
    if (adoption.comment === null) return '函数要写说明';
    const flaws = flawsOfFunction(functionOf(c, adoption, files));
    if (flaws.length > 0) return flaws.join('；');
  }
  return null;
}

/** root 是写进哪个工作目录，测试时换成临时的。 */
export function reviews(pool: Pool, stack = devStack, root = ROOT) {
  const readOnly = stack.checker.keeper === undefined ? null : '在容器里运行，文件在镜像里，写了也留不住。到本机的工作目录里做';

  async function connected<T>(work: (client: Client) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
      return await work(client);
    } finally {
      client.release();
    }
  }
  /** 处置和写文件，一次只做一件。 */
  const alone = <T>(operatorId: string, work: (client: Client) => Promise<T>): Promise<T> => connected(async (client) => {
    if (readOnly !== null) throw new Rejected(409, readOnly);
    await client.query('BEGIN');
    try {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [LOCK]);
      await assertOperator(client, operatorId);
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    }
  });
  async function assertOperator(client: Client, operatorId: string): Promise<void> {
    const { rowCount } = await client.query('SELECT FROM app.operator WHERE operator_id = $1', [operatorId]);
    if (rowCount === 0) throw new Rejected(400, '没有这个工号，请重新签入');
  }
  async function running(client: Client) {
    const run = await currentRun(client);
    if (!run) throw new Rejected(409, '还没有生效的发布，先执行 pnpm stack:up');
    return run;
  }

  async function load(client: Client): Promise<Known> {
    const [files, rows] = [workingFiles(root), await storedCandidates(client)];
    const maps = readMaps(files[MAPPING]!);
    const codes: Known['codes'] = [];
    for (const { class: rootClass, table, classColumn } of maps) {
      if (classColumn === null) continue;
      const { rows: found } = await client.query<{ code: string }>(`SELECT DISTINCT ${escapeIdentifier(classColumn)}::text AS code FROM ${escapeIdentifier(table)}`);
      codes.push({ root: rootClass, present: new Set(found.map((r) => r.code)) });
    }
    return { files, rows, maps, codes, terms: termsOf(files, rows) };
  }
  /** 还能处置的一条。写进文件的要改就改文件。 */
  function openRow({ rows }: Known, id: string): Stored {
    const row = rows.find((r) => r.id === id);
    if (!row) throw new Rejected(404, '没有这条候选');
    if (row.written) throw new Rejected(409, '已经写进文件了，要改就改文件');
    return row;
  }
  /** 除了 id 这一条，已经用掉的英文名。 */
  const takenBut = (id: string, { files, rows }: Known) =>
    new Set([...namesIn(files), ...rows.flatMap((r) => (r.id === id ? [] : waitingAs(r)?.name ?? []))]);

  const waitingIn = (rows: Stored[]): Choice[] =>
    rows.flatMap(({ id, content, disposal, written }) => (written || disposal === null || disposal.status === 'rejected' ? [] : [{ id, content, disposal }]));
  async function choices(client: Client): Promise<Choice[]> {
    const found = waitingIn(await storedCandidates(client));
    if (found.length === 0) throw new Rejected(409, '没有要写的，先采纳或者合并');
    return found;
  }

  const list = (): Promise<Extracted> => connected(async (client) => {
    const { releaseId } = await running(client);
    const known = await load(client);
    const latest = (source: CandidateSource) => {
      const times = known.rows.filter((r) => r.source === source).map((r) => r.extracted_at.getTime());
      return times.length === 0 ? null : new Date(Math.max(...times)).toISOString();
    };
    return {
      release: releaseId, extracted_at: { tables: latest('tables'), rules: latest('rules'), documents: latest('documents') },
      candidates: known.rows.map((row) => review(row, known)), terms: known.terms.map(({ name, label, kind }) => ({ name, label, kind })), read_only: readOnly,
    };
  });

  return {
    list,

    /** 活动文档的全文，标出处用。 */
    documents: (): Files => workingDocs(root),

    /** 照这样采纳会写哪几行，不存处置。 */
    preview: (id: string, adoption: Adoption): Promise<AdoptionPreview> => connected(async (client) => {
      const known = await load(client);
      const { content } = openRow(known, id);
      const refused = against(content, adoption, known, takenBut(id, known));
      if (refused !== null) return { refused, files: [] };
      return { refused, files: linesFor(known.files, waitingIn(known.rows).filter((c) => c.id !== id), { id, content, disposal: { status: 'adopted', adoption } }) };
    }),

    /** 重跑表结构和口径两路。不调用模型。 */
    async refresh(operatorId: string): Promise<Extracted> {
      await connected((client) => assertOperator(client, operatorId));
      const extracted = fromExtraction(await extract(pool, stack));
      await connected((client) => saveCandidates(client, extracted));
      return list();
    },

    /** disposal 是空的就是反悔，回到待定。 */
    async dispose(id: string, operatorId: string, disposal: Disposal | null): Promise<Extracted> {
      await alone(operatorId, async (client) => {
        const known = await load(client);
        const { content } = openRow(known, id);
        if (disposal?.status === 'adopted') {
          const reason = against(content, disposal.adoption, known, takenBut(id, known));
          if (reason !== null) throw new Rejected(400, reason);
        }
        if (disposal?.status === 'merged') {
          const [phrase, into] = [phraseOf(content), known.terms.find((t) => t.name === disposal.into)];
          if (phrase === null) throw new Rejected(400, '它没有中文说法，合并不了。和已有的重复的，驳回就行');
          if (!into) throw new Rejected(400, `本体里没有 ${disposal.into}`);
          if (into.label === phrase || into.synonyms.includes(phrase)) throw new Rejected(400, `${into.label}已经有“${phrase}”这个说法了`);
        }
        await decide(client, id, disposal, operatorId);
      });
      return list();
    },

    /** 照默认的名字整批采纳，有一条不行就都不采纳。 */
    async adoptAll(ids: string[], operatorId: string): Promise<Extracted> {
      await alone(operatorId, async (client) => {
        const known = await load(client);
        const taken = takenBut('', known);
        const reasons: string[] = [];
        for (const id of new Set(ids)) {
          const { content, source, disposal } = openRow(known, id);
          const adoption = proposedOf(content, known);
          const reason = source !== 'tables' ? '只有表结构来的能整批采纳' : disposal !== null ? '已经处置过了' : against(content, adoption, known, taken);
          if (reason !== null) reasons.push(`${id}：${reason}`);
          taken.add(adoption.name);
          await decide(client, id, { status: 'adopted', adoption }, operatorId);
        }
        if (reasons.length > 0) throw new Rejected(400, reasons.join('\n'));
      });
      return list();
    },

    plan: (operatorId: string): Promise<WritePlan> => alone(operatorId, async (client) =>
      (await prepare(stack, root, await choices(client), (await running(client)).asOf)).plan),

    /** 照看过的那份计划写。重新算一遍，和看过的不一样就不写。 */
    write: (operatorId: string, token: string): Promise<WrittenFiles> => alone(operatorId, async (client) => {
      const { plan, changed, basis } = await prepare(stack, root, await choices(client), (await running(client)).asOf);
      if (plan.token !== token) throw new Rejected(409, '看过以后，文件或者处置又变了，没有写。重新看一遍');
      if (plan.problems.length > 0) throw new Rejected(409, `核对没有通过，没有写：\n${plan.problems.join('\n')}`);
      await client.query('UPDATE app.candidate SET written_at = now() WHERE candidate_id = ANY($1)', [plan.ids]);
      if (stateOf(root) !== basis) throw new Rejected(409, '核对的时候文件又变了，没有写。重新看一遍');
      replaceFiles(root, changed);
      return { files: Object.keys(changed) };
    }),
  };
}
