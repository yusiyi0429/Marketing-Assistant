// 发布页：提交、逐处复核、启用、回滚。约定见实施计划第 16 节 M7 的“发布怎么走”。
// 前一半把两份文件的差别拆成一处一处，说成中文；后一半接在一个库和一套进程上。
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Client, Pool } from 'pg';
import { parse } from 'yaml';
import type { CountChange, ReleaseChange, ReleaseDetail, Releases, ReleaseSummary, ReviewMark } from '../api.ts';
import { BUILD_DIR, ROOT } from '../config.ts';
import { evidence } from '../engine/evaluate.ts';
import { devStack, stackOn } from '../engine/processes.ts';
import {
  activate, activeRun, checkFiles, currentRun, insertRelease, releasedFiles, releaseWith, semanticsOf, temporaryRun, workingDocs, workingFiles, type ActiveRun, type Files,
} from '../engine/release.ts';
import { MAPPING, SHAPES } from '../extract/ontology-text.ts';
import { aligned, type Mark } from '../line-diff.ts';
import { Rejected } from '../rejected.ts';
import { compileRules, TYPES } from '../rules/compile.ts';
import { withoutQuotes } from '../rules/functions.ts';
import { generate, relationIn } from '../rules/generate.ts';
import { parseRules, RuleProblems } from '../rules/load.ts';
import { FUNCTIONS, readback } from '../rules/readback.ts';
import type { Semantics } from '../semantic/semantics.ts';
import { customersFrom } from '../sparql.ts';
import { definitionsOf } from './definitions.ts';
import { countedFrom, gateChangeOf, movedIn, movesOf, segmentChanges, type Counted, type Reading, type Readings, type Weight } from './moves.ts';

// ---------- 拆成一处一处 ----------

/** 定义里的一项，例如中文名、版本、条件。raw 只用来看变没变；values 是说给人听的，说不出来的是空的；weight 是改了它会影响谁。 */
type Fact = { raw: string; values: string[]; weight: Weight };
/** 文件里的一处定义。kind 是哪一种，例如客群；note 是新加的时候补一句的；facts 按说法存，内容读不懂的是空的。 */
type Piece = { name: string; title: string; kind: string; note: string | null; line: number; text: string; facts: Map<string, Fact> | null };
type Line = { line: number; text: string };

const WEIGHTS: Weight[] = ['nobody', 'users', 'anyone'];
const heaviest = (weights: Weight[]): Weight => WEIGHTS[Math.max(0, ...weights.map((w) => WEIGHTS.indexOf(w)))]!;
const add = (facts: Map<string, Fact>, what: string, { raw, values, weight }: Fact) => {
  const known = facts.get(what);
  facts.set(what, known ? { raw: `${known.raw}\n${raw}`, values: [...known.values, ...values], weight: heaviest([known.weight, weight]) } : { raw, values, weight });
};

/** 依次是空白、注释、字符串、IRI、标点，和别的词。句点只有后面是空白时才是一句的结束。 */
const TOKEN = /\s+|#[^\n]*|"""[^]*?"""|"(?:[^"\\\n]|\\.)*"|<[^<>\s]*>|[;,[\]()]|(?:[^\s;,[\]()"<>#.]|\.(?=[^\s;,[\]()"<>#]))+|[^]/g;

type Statement = Line & { tokens: string[] };

/** 把 Turtle 拆成一句一句，和句子外面的注释。只管拆，写得对不对由 Fuseki 去查。 */
function statementsOf(ttl: string): { statements: Statement[]; comments: Line[] } {
  const statements: Statement[] = [];
  const comments: Line[] = [];
  let [line, depth] = [1, 0];
  let open: Statement | null = null;
  for (const [token] of ttl.matchAll(TOKEN)) {
    const isSpace = /^\s/.test(token);
    if (!open && token.startsWith('#')) comments.push({ line, text: token });
    else if (!open && !isSpace) statements.push(open = { line, text: '', tokens: [] });
    if (open) {
      open.text += token;
      if (!isSpace && !token.startsWith('#')) open.tokens.push(token);
      if ('[('.includes(token)) depth++;
      if ('])'.includes(token)) depth--;
      if (token === '.' && depth <= 0) [open, depth] = [null, 0];
    }
    line += token.split('\n').length - 1;
  }
  return { statements, comments };
}

/** 句子讲的是谁：:Customer 和 <#CustomerMap> 只留名字，前缀连同它的名字。 */
const subjectOf = ([first, second]: string[]): string => (first === '@prefix' ? `@prefix ${second}` : first!.replace(/^:|^<#(.*)>$/, '$1'));

/** 每个名字的中文名。 */
function labelsIn(files: Files): Map<string, string> {
  const all = Object.keys(files).filter((path) => path.endsWith('.ttl')).flatMap((path) => statementsOf(files[path]!).statements);
  return new Map(all.flatMap(({ tokens }) => {
    const at = tokens.indexOf('rdfs:label');
    return at < 0 ? [] : [[subjectOf(tokens), unquoted(tokens[at + 1] ?? '')]];
  }));
}
const unquoted = (literal: string): string => literal.replace(/^"([^]*)"$/, '$1').replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c));

const PREDICATES: Record<string, string> = {
  a: '种类', 'rdfs:label': '中文名', 'skos:altLabel': '同义词', 'rdfs:comment': '说明', ':unit': '单位',
  'rdfs:subClassOf': '上级', 'rdfs:domain': '属于', 'rdfs:range': '取值的类型', 'owl:inverseOf': '反方向',
};
/** 只是说法，回读和起草时用，圈人不看。 */
const WORDING = ['rdfs:label', 'skos:altLabel', 'rdfs:comment', ':unit'];
const TYPE_NAMES: Record<string, string> = { 'owl:Class': '类', 'owl:DatatypeProperty': '属性', 'owl:ObjectProperty': '关系', 'owl:AnnotationProperty': '注解' };

/** 认得的写法才说得准影响谁：自己的注解，和上面列着的那几样，值里没有方括号。 */
function weightOf(file: string, predicate: string, [first]: string[]): Weight {
  if (file === SHAPES || WORDING.includes(predicate)) return 'nobody';
  const isKnown = predicate.startsWith(':') || (predicate in PREDICATES && (predicate !== 'a' || first!.startsWith(':') || first! in TYPE_NAMES));
  return file !== MAPPING && isKnown && !'[('.includes(first!) ? 'users' : 'anyone';
}

/** 一句里的每一项。方括号里的一整块说不出来，只记原样。 */
function factsOf(file: string, [, ...tokens]: string[], labels: Map<string, string>): Map<string, Fact> {
  const facts = new Map<string, Fact>();
  const nameOf = (term: string) => labels.get(term.replace(/^:/, '')) ?? TYPE_NAMES[term] ?? TYPES[term]?.name ?? term.replace(/^:/, '');
  let predicate: string | null = null;
  let [object, depth] = [[] as string[], 0];
  const close = () => {
    const [first] = object;
    if (predicate !== null && first !== undefined) {
      const values = '[('.includes(first) ? [] : [first.startsWith('"') ? unquoted(first) : nameOf(first)];
      add(facts, PREDICATES[predicate] ?? nameOf(predicate), { raw: object.join(' '), values, weight: weightOf(file, predicate, object) });
    }
    object = [];
  };
  for (const token of tokens) {
    if (depth === 0 && ';.'.includes(token)) {
      close();
      predicate = null;
    } else if (depth === 0 && token === ',') close();
    else if (predicate === null) predicate = token;
    else {
      object.push(token);
      if ('[('.includes(token)) depth++;
      if ('])'.includes(token)) depth--;
    }
  }
  return facts;
}

/** 这一句声明的是哪一种，新加的时候补一句什么。 */
function kindOf(file: string, tokens: string[], labels: Map<string, string>): Pick<Piece, 'kind' | 'note'> {
  const after = (predicate: string) => (tokens.includes(predicate) ? tokens[tokens.indexOf(predicate) + 1]! : null);
  const about = (predicate: string) => { const name = after(predicate)?.replace(/^:/, ''); return name === undefined ? null : labels.get(name) ?? name; };
  const plain = (kind: string) => ({ kind, note: null });
  if (file === MAPPING) return plain('绑定');
  if (file === SHAPES) return plain('约束');
  if (after(':valueOf') !== null) return { kind: '取值', note: `${about(':valueOf')}的取值` };
  switch (after('a')) {
    case 'owl:Class': return after(':definedIn') !== null ? plain('客群') : { kind: '类', note: after('rdfs:subClassOf') === null ? null : `上级是“${about('rdfs:subClassOf')}”` };
    case 'owl:DatatypeProperty': return after(':derivedFrom') !== null ? { kind: '换算', note: `由${about(':derivedFrom')}换算` } : plain('属性');
    case 'owl:ObjectProperty': return { kind: '关系', note: after('owl:inverseOf') === null ? null : `反方向是“${about('owl:inverseOf')}”` };
    case ':Policy': return plain('策略');
    default: return plain(after('a')?.startsWith(':') ? '活动' : '注解');
  }
}

/** 绑定和约束没有自己的中文名，照它说的那个类叫。 */
function titleOf(tokens: string[], labels: Map<string, string>): string {
  const about = (predicate: string) => tokens.includes(predicate) && labels.get(tokens[tokens.indexOf(predicate) + 1]!.replace(/^:/, ''));
  const [bound, limited] = [about('rr:class'), about('sh:targetClass')];
  return bound ? `${bound}的绑定` : limited ? `${limited}的约束` : labels.get(subjectOf(tokens)) ?? subjectOf(tokens);
}

/** 一个名字一处。同一个名字写了几句的合在一起。 */
function piecesOf(file: string, statements: Statement[], labels: Map<string, string>): Map<string, Piece> {
  return new Map([...Map.groupBy(statements, (s) => subjectOf(s.tokens))].map(([name, own]) => {
    const facts = new Map<string, Fact>();
    for (const { tokens } of own) for (const [what, fact] of factsOf(file, tokens, labels)) add(facts, what, fact);
    return [name, { name, title: titleOf(own[0]!.tokens, labels), ...kindOf(file, own[0]!.tokens, labels), line: own[0]!.line, text: own.map((s) => s.text).join('\n'), facts }];
  }));
}

/** 口径和函数里要编译才说得出来的几项，按定义的名字存。 */
type Readbacks = Map<string, Record<string, string[]>>;
/** 编译好的一份文件，连同说得出来的那几项。 */
export type Read = Reading & { said: Readbacks };

export function readingOf(files: Files, semantics: Semantics, asOf: string): Read {
  const { enumValues } = semantics.vocabulary;
  const { compiled, view } = definitionsOf(files, semantics, generate(compileRules(parseRules(files), semantics), enumValues, asOf).campaigns);
  const said = new Map<string, Record<string, string[]>>([
    ...view.classes.map((c) => [c.name, { when: c.conditions }] as const),
    ...view.policies.map((p) => [p.name, { unless: p.conditions }] as const),
    ...view.campaigns.map((c) => [c.name, {
      when: c.conditions.filter((k) => k.layer === 'eligibility').map((k) => k.text),
      order: compiled.campaigns.flatMap(({ campaign, order }) => (campaign.name === c.name && order ? [`照${order.label}从大到小`] : [])),
    }] as const),
    // 参数都取最大的来说。范围变了另有一项
    ...compiled.functions.map(({ rule, at }) => {
      const { fn, property, record, where } = at(Object.fromEntries(Object.entries(rule.params ?? {}).map(([param, { max }]) => [param, max])));
      const how = fn === 'count' || !property ? '数一共几条' : `${property.label}${FUNCTIONS[fn as keyof typeof FUNCTIONS]}`;
      return [rule.function, { compute: [`${record.label}里，${readback(where, enumValues)}，${how}`] as string[] }] as const;
    }),
  ]);
  return { said, compiled, view, files, semantics };
}

const KEYS: Record<string, string> = {
  label: '中文名', description: '说明', version: '版本', when: '条件', unless: '条件', effective: '生效期', order: '名单的排法', source: '出处', rule: '编号',
  applies_to: '适用的活动类', layer: '管哪一层', waived_by: '什么时候放过', compute: '算法', by: '由谁提交', assistant: '助手能不能提议',
};
/** 改了也圈到同样的人的几项。 */
const QUIET_KEYS = ['label', 'description', 'version', 'source', 'rule'];
const FILE_KINDS: [directory: string, kind: string][] = [['rules/segments/', '客群'], ['rules/policies/', '策略'], ['rules/campaigns/', '活动'], ['functions/', '函数'], ['actions/', '动作']];
const CODES: Record<string, string> = { suitability: '适合', contact: '能联系', appointment: '客户自己约了时间', true: '能', false: '不能' };

/** 一个 YAML 文件就是一处。read 是编译出来的，没有编译成的说不出条件。 */
function wholeFile(file: string, text: string, labels: Map<string, string>, read: Read | null): Piece {
  const name = /^(?:segment|policy|campaign|function|action):\s*(\w+)/m.exec(text)?.[1] ?? file.replace(/^.*\/|\.\w+$/g, '');
  const title = `${labels.get(name) ?? name}${file.startsWith('rules/') ? '的口径' : ''}`;
  const kind = FILE_KINDS.find(([directory]) => file.startsWith(directory))?.[1] ?? '文件';
  const unread: Piece = { name, title, kind, note: null, line: 1, text: text.trimEnd(), facts: null };
  const weightOfKey = (key: string): Weight => (kind === '动作' || QUIET_KEYS.includes(key) ? 'nobody' : 'users');
  let written: Record<string, unknown>;
  try {
    written = parse(text) as typeof written;
  } catch {
    return unread; // 改到一半，写法还不对
  }
  if (typeof written !== 'object' || written === null) return unread;
  const facts = new Map<string, Fact>();
  for (const [key, value] of Object.entries(written)) {
    const raw = JSON.stringify(withoutQuotes({ value }));
    if (key === 'params' && file.startsWith('functions/') && value) {
      for (const [param, range] of Object.entries(value as Record<string, { label?: string; min?: number; max?: number }>)) {
        add(facts, `参数 ${param} `, { raw: JSON.stringify(range), values: [`${range?.label}，${range?.min} 至 ${range?.max}`], weight: weightOfKey(key) });
      }
      continue;
    }
    const said = read?.said.get(name)?.[key];
    const simple = key === 'effective' ? Object.values(value ?? {}).join(' 至 ') : key === 'source' ? Object.values(value ?? {}).join(' ') : typeof value === 'object' ? null : String(value);
    add(facts, KEYS[key] ?? key, { raw, values: said ?? (simple === null ? [] : [CODES[simple] ?? labels.get(simple) ?? simple]), weight: weightOfKey(key) });
    const quotes = quotesIn(value);
    if (quotes.length > 0) add(facts, '原句', { raw: JSON.stringify(quotes), values: quotes, weight: 'nobody' });
  }
  return { ...unread, title: 'label' in written ? String(written.label) : title, facts };
}

function quotesIn(part: unknown): string[] {
  if (typeof part !== 'object' || part === null) return [];
  return Object.entries(part).flatMap(([key, inner]) => (key === 'quote' ? [String(inner)] : quotesIn(inner)));
}

// ---------- 说成中文 ----------

const ONLY_COMMENTS = '只改了注释或者排版';
/** 数字不加引号。 */
const shown = (value: string): string => (/^[\d.,]+$/.test(value) ? ` ${value} ` : `“${value}”`);

/** 换了一样多的，成对说从什么改成什么；不一样多的，说加了哪些、去掉了哪些。 */
function compared(what: string, before: string[], after: string[]): string[] {
  const [gone, come] = [before.filter((v) => !after.includes(v)), after.filter((v) => !before.includes(v))];
  if (gone.length === come.length) return gone.map((v, i) => `${what}从${shown(v)}改成${shown(come[i]!)}`.trim());
  return [...gone.map((v) => `去掉了${what}${shown(v)}`.trim()), ...come.map((v) => `加了${what}${shown(v)}`.trim())];
}

/** 后来的哪几行是新的，原来的哪几行没有了。 */
function lineDiff(before: Line[], after: Line[]): { gone: Line[]; come: Line[] } {
  const rows = aligned(before, after);
  const marked = (mark: Mark) => rows.filter((r) => r.mark === mark).map((r) => r.line);
  return { gone: marked('gone'), come: marked('come') };
}

const linesOf = ({ line, text }: Piece): Line[] => text.split('\n').map((own, i) => ({ line: line + i, text: own }));
/** 3、4、5、9 写成“3 至 5、9”。 */
function ranges(numbers: number[]): string {
  const starts = numbers.filter((n) => !numbers.includes(n - 1));
  return starts.map((from) => {
    let to = from;
    while (numbers.includes(to + 1)) to++;
    return from === to ? String(from) : `${from} 至 ${to}`;
  }).join('、');
}
function changedLines(before: Piece, after: Piece): string {
  const { gone, come } = lineDiff(linesOf(before), linesOf(after));
  return come.length > 0 ? `改了第 ${ranges(come.map((l) => l.line))} 行` : `去掉了原来的第 ${ranges(gone.map((l) => l.line))} 行`;
}

function says(before: Piece, after: Piece): string[] {
  if (!before.facts || !after.facts) return [changedLines(before, after)];
  const said: string[] = [];
  let unsaid = false;
  for (const what of new Set([...before.facts.keys(), ...after.facts.keys()])) {
    const [a, b] = [before.facts.get(what), after.facts.get(what)];
    if (a?.raw === b?.raw) continue;
    // 两边都写着，只有一边说得出来（另一边没有编译成），就不说
    const own = a && b && (a.values.length === 0 || b.values.length === 0) ? [] : compared(what, a?.values ?? [], b?.values ?? []);
    if (own.length === 0) unsaid = true;
    said.push(...own);
  }
  if (unsaid) said.push(changedLines(before, after));
  return said.length > 0 ? said : [ONLY_COMMENTS];
}
/** 新加的把写了的都说一遍。 */
function saysNew({ facts, text }: Piece): string[] {
  const said = [...facts ?? []].filter(([, { values }]) => values.length > 0).map(([what, { values }]) => `${what}${values.map(shown).join('、')}`.trim());
  return said.length > 0 ? said : [`新加的，一共 ${text.split('\n').length} 行`];
}

type Change = Omit<ReleaseChange, 'review'>;
/** 还没有看动到谁的一处。 */
type Draft = Omit<Change, 'moves' | 'gate'> & { weight: Weight };

/** 改了的是哪几项，原来没有的、后来没有的都算。有一边读不懂的是空的。 */
function differing(before: Piece | undefined, after: Piece | undefined): [what: string, weight: Weight][] | null {
  if (before?.facts === null || after?.facts === null) return null;
  const [a, b] = [before?.facts ?? new Map<string, Fact>(), after?.facts ?? new Map<string, Fact>()];
  return [...new Set([...a.keys(), ...b.keys()])].filter((what) => a.get(what)?.raw !== b.get(what)?.raw)
    .map((what) => [what, heaviest([a.get(what), b.get(what)].flatMap((fact) => fact?.weight ?? []))]);
}

/** 改的只有一项就说是哪一项，版本跟着变的不算；绑定和约束里的说不出来。 */
function sortOf(kind: string, facts: [what: string, weight: Weight][] | null): string {
  const own = facts?.filter(([what]) => what !== '版本');
  if (own?.length === 0) return facts!.length === 0 ? '改注释' : '改版本';
  return own?.length === 1 && !['绑定', '约束'].includes(kind) ? `改${own[0]![0].replace(/^参数.*/, '参数')}` : `改${kind}`;
}

function draftOf(file: string, before: Piece | undefined, after: Piece | undefined): Draft {
  const { name, title, kind, note } = (after ?? before)!;
  const facts = differing(before, after);
  const common = {
    id: `${file}#${name}`, file, title, before: before?.text ?? null, after: after?.text ?? null, subject: name, note: null,
    weight: facts === null ? 'anyone' as const : heaviest(facts.map(([, weight]) => weight)),
  };
  if (!before) return { ...common, kind: 'added', says: saysNew(after!), sort: `新${kind}`, note };
  if (!after) return { ...common, kind: 'removed', says: ['整条去掉了'], sort: `去掉${kind}` };
  return { ...common, kind: 'changed', says: says(before, after), sort: sortOf(kind, facts) };
}

/** 照发布页上看的先后。 */
const DIRECTORIES = ['ontology/', 'functions/', 'rules/', 'actions/'];
const orderOf = (file: string) => DIRECTORIES.findIndex((directory) => file.startsWith(directory));

/** 新客群圈到几位，几个活动用。没有算过人数的只说用没用。 */
function noteOfSegment(name: string, { view }: Read, counted: Counted | null): string {
  const uses = view.classes.find((c) => c.name === name)?.usage.campaigns.length ?? 0;
  const count = counted?.segments.find((s) => s.segment === name)?.after;
  return [...(count === undefined ? [] : [`圈到 ${count.toLocaleString('en-US')} 人`]), uses === 0 ? '还没有活动用' : `${uses} 个活动用`].join('，');
}

/** 两份文件不一样的每一处，一条定义一处。文件不同，就至少有一处。没有编译成的，read 是空的，条件只说得出改了第几行。counted 是提交时算的人数。 */
export function changesOf(before: Files, after: Files, read: Readings<Read>, counted: Counted | null = null): Change[] {
  const drafts = draftsOf(before, after, read);
  const moves = counted && movesOf(drafts, movedIn(counted), read);
  return drafts.map(({ weight: _, ...change }, i) => {
    const gate = change.kind === 'changed' && change.file.startsWith('rules/segments/') ? gateChangeOf(change.subject, read, counted) : null;
    return {
      ...change, gate, moves: moves && moves[i]!, sort: gate ? '改门槛' : change.sort,
      note: change.sort === '新客群' && read.after ? noteOfSegment(change.subject, read.after, counted) : change.note,
    };
  });
}

function draftsOf(before: Files, after: Files, read: Readings<Read>): Draft[] {
  const labels = new Map([...labelsIn(before), ...labelsIn(after)]); // 两边用同一份，上级自己改了名字，不会每个下级都报一遍
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((file) => before[file] !== after[file]);
  return changed.sort((a, b) => orderOf(a) - orderOf(b) || (a < b ? -1 : 1)).flatMap((file): Draft[] => {
    const [old, now] = [before[file], after[file]];
    if (!file.endsWith('.ttl')) {
      return [draftOf(file, old === undefined ? undefined : wholeFile(file, old, labels, read.before), now === undefined ? undefined : wholeFile(file, now, labels, read.after))];
    }
    const [a, b] = [statementsOf(old ?? ''), statementsOf(now ?? '')];
    const [was, is] = [piecesOf(file, a.statements, labels), piecesOf(file, b.statements, labels)];
    const changes = [...new Set([...is.keys(), ...was.keys()])].filter((name) => was.get(name)?.text !== is.get(name)?.text).map((name) => draftOf(file, was.get(name), is.get(name)));
    const { gone, come } = lineDiff(a.comments, b.comments);
    // 定义外面的注释、空行和先后
    if (gone.length === 0 && come.length === 0 && changes.length > 0) return changes;
    const textOf = (lines: Line[]) => (lines.length === 0 ? null : lines.map((l) => l.text).join('\n'));
    return [...changes, {
      id: `${file}#注释`, file, title: '注释', kind: 'changed', says: [ONLY_COMMENTS], before: textOf(gone), after: textOf(come), subject: '注释', sort: '改注释', note: null, weight: 'nobody',
    }];
  });
}

// ---------- 人数 ----------

/** 均匀取 n 个，不够就全取。先排好序，同样的人群每次取到的相同。 */
const spread = (ids: Set<string>, n: number): string[] => {
  const sorted = [...ids].sort((a, b) => Number(a) - Number(b));
  const length = Math.min(n, sorted.length);
  return Array.from({ length }, (_, i) => sorted[Math.floor((i * sorted.length) / length)]!);
};

/** 每个活动现在能联系几位，换成新的能联系几位。例子和影响预览的一样：多出来的人看旧口径哪一条没过，少掉的人看新口径。 */
async function countChanges(before: ActiveRun, after: ActiveRun): Promise<CountChange[]> {
  const has = (run: ActiveRun, campaign: string) => run.campaigns.some((c) => c.campaign === campaign);
  const contactable = async (run: ActiveRun, campaign: string) => new Set(
    has(run, campaign) ? await customersFrom(run.endpoint, `SELECT DISTINCT ?c WHERE { ?c :${relationIn(run.campaigns, 'contactableFor')} :${campaign} }`) : []);
  const examples = async (run: ActiveRun, campaign: string, ids: Set<string>) => {
    if (!has(run, campaign)) return [];
    const failures = await Promise.all(spread(ids, 3).map(async (id) =>
      (await evidence(run, id, campaign)).conditions.filter((c) => c.status !== 'met').map((c) => `${c.text}（实际：${c.shown ?? '缺数据'}）`).join('；')));
    return failures.filter((text) => text !== ''); // 数完以后这位客户的数据正好改了，就没有原因可说
  };

  const labels = new Map([...before.campaigns, ...after.campaigns].map((c) => [c.campaign, c.label]));
  const changes: CountChange[] = [];
  for (const [campaign, label] of labels) {
    const [old, now] = await Promise.all([contactable(before, campaign), contactable(after, campaign)]);
    const [added, removed] = [now.difference(old), old.difference(now)];
    changes.push({
      campaign, label, before: old.size, after: now.size, added: added.size, removed: removed.size,
      added_examples: await examples(before, campaign, added), removed_examples: await examples(after, campaign, removed),
    });
  }
  return changes;
}

// ---------- 发布 ----------

/** 全部发布，新的在前。两个名字都是空的是 stack:up 存的第一个，不用复核。 */
export async function summaries(client: Client): Promise<ReleaseSummary[]> {
  const { rows } = await client.query<Omit<ReleaseSummary, 'created_at'> & { created_at: Date }>(
    `SELECT release_id AS id, created_by, reviewed_by, created_at, CASE
       WHEN release_id = (SELECT release_id FROM app.active_run) THEN 'running'
       WHEN reviewed_by IS NOT NULL OR created_by IS NULL THEN 'ready'
       WHEN EXISTS (SELECT FROM app.release_review v WHERE v.release_id = r.release_id AND verdict = 'returned') THEN 'returned'
       ELSE 'in_review' END AS state
     FROM app.rule_release r ORDER BY release_id DESC`);
  return rows.map((r) => ({ ...r, created_at: r.created_at.toISOString() }));
}

/** 提交时另起的进程用这几个端口，不碰正在运行的。 */
const spareStack = stackOn('-submit', { fuseki: 0, ontop: 38100, checker: 33060 }, join(BUILD_DIR, 'submit'));
/** spare 是提交时另起的进程，root 是工作目录。测试换成自己的。 */
export type ReleaseOptions = { spare?: typeof spareStack; root?: string };

type Stored = { id: number; files: Files; against: number | null; counts: Counted | CountChange[] | null; base: Files | null };

/** 引擎起不来，多半是文件写得不对，原因在它的日志里，要给人看。 */
const explained = (what: string) => (e: unknown): never => {
  if (e instanceof Rejected || e instanceof RuleProblems) throw e;
  console.error(e);
  throw new Rejected(409, `${what}：${(e as Error).message}`);
};

export function releases(pool: Pool, stack = devStack, { spare = spareStack, root = ROOT }: ReleaseOptions = {}) {
  let submitting = false;

  async function connected<T>(work: (client: Client) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
      return await work(client);
    } finally {
      client.release();
    }
  }
  async function inTransaction<T>(client: Client, work: () => Promise<T>): Promise<T> {
    await client.query('BEGIN');
    try {
      const result = await work();
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    }
  }

  async function running(client: Client): Promise<{ releaseId: number; asOf: string }> {
    const run = await currentRun(client);
    if (!run) throw new Rejected(409, '还没有生效的发布，先执行 pnpm stack:up');
    return run;
  }
  async function operatorNamed(client: Client, operatorId: string): Promise<string> {
    const { rows } = await client.query<{ name: string }>('SELECT name FROM app.operator WHERE operator_id = $1', [operatorId]);
    if (!rows[0]) throw new Rejected(400, '没有这个工号，请重新签入');
    return rows[0].name;
  }
  /** base 是和谁比：提交时正在运行的那个；没有记的和前一个比，第一个没有可比的。 */
  async function stored(client: Client, id: string): Promise<Stored> {
    const { rows } = await client.query<Stored>(
      `SELECT r.release_id AS id, r.files, r.against, r.counts, b.files AS base FROM app.rule_release r
       LEFT JOIN app.rule_release b ON b.release_id = coalesce(r.against, (SELECT max(release_id) FROM app.rule_release WHERE release_id < r.release_id))
       WHERE r.release_id::text = $1`, [id]);
    if (!rows[0]) throw new Rejected(404, '没有这个发布');
    return rows[0];
  }

  /** 改到一半的编译不了，条件就只说改了第几行；真的有什么问题，提交时会报。 */
  const readable = async (files: Files, asOf: string): Promise<Read | null> => {
    try {
      return readingOf(files, await semanticsOf(spare, files), asOf);
    } catch (e) {
      if (!(e instanceof RuleProblems)) console.error(e);
      return null;
    }
  };
  async function compare(before: Files, after: Files, asOf: string, counted: Counted | null = null): Promise<Change[]> {
    // 只改了本体、又没有动到人的，不用编译就说得出来
    const needed = [...Object.keys(before), ...Object.keys(after)].some((file) => /^(rules|functions)\//.test(file) && before[file] !== after[file]) || (counted !== null && movedIn(counted).length > 0);
    return changesOf(before, after, { before: needed ? await readable(before, asOf) : null, after: needed ? await readable(after, asOf) : null }, counted);
  }

  async function list(): Promise<Releases> {
    const { asOf, released, all, files, isSaved } = await connected(async (client) => {
      const { releaseId, asOf } = await running(client);
      const files = workingFiles(root);
      return { asOf, files, released: (await stored(client, String(releaseId))).files, all: await summaries(client), isSaved: await releaseWith(client, files) !== null };
    });
    return { as_of: asOf, working: isSaved ? [] : (await compare(released, files, asOf)).map((c) => ({ ...c, review: null })), releases: all };
  }

  async function detail(id: string): Promise<ReleaseDetail> {
    const { release, asOf, summary, marks } = await connected(async (client) => {
      const release = await stored(client, id);
      const { rows } = await client.query<Omit<ReviewMark, 'at'> & { change_id: string; at: Date }>(
        'SELECT change_id, verdict, reason, reviewed_by AS by, reviewed_at AS at FROM app.release_review WHERE release_id = $1', [release.id]);
      return { release, asOf: (await running(client)).asOf, summary: (await summaries(client)).find((s) => s.id === release.id)!, marks: rows };
    });
    const { campaigns, counted } = countedFrom(release.counts);
    const changes = release.base === null ? [] : await compare(release.base, release.files, asOf, counted);
    return {
      ...summary, against: release.against, counts: campaigns, segments: counted?.segments ?? null,
      changes: changes.map((c): ReleaseChange => {
        const mark = marks.find((m) => m.change_id === c.id);
        return { ...c, review: mark ? { verdict: mark.verdict, reason: mark.reason, by: mark.by, at: mark.at.toISOString() } : null };
      }),
    };
  }

  /** 内容已经存过的，说是哪一个，接着该做什么。 */
  async function refuseSaved(client: Client, files: Files): Promise<void> {
    const id = await releaseWith(client, files);
    const known = (await summaries(client)).find((s) => s.id === id);
    if (!known) return;
    throw new Rejected(409, {
      running: `工作目录和正在运行的发布 ${id} 相同，没有可以提交的`,
      ready: `内容和发布 ${id} 相同，它不用再复核，直接启用它`,
      in_review: `内容和发布 ${id} 相同，它还没有复核完，接着复核它`,
      returned: `内容和发布 ${id} 相同，它有退回的。改了文件再提交`,
    }[known.state]);
  }

  /** 复核都走这里：核对是谁、还能不能改，记下 write 写的。全部通过的那一刻，在同一个事务里记上复核人，这个发布就能启用了。 */
  async function judge(id: string, operatorId: string, write: (client: Client, name: string, changes: ReleaseDetail['changes']) => Promise<void>): Promise<ReleaseDetail> {
    const { changes } = await detail(id); // 发布存下就不变，不用在事务里算
    await connected((client) => inTransaction(client, async () => {
      const name = await operatorNamed(client, operatorId);
      // 锁住这个发布：两个人同时通过最后两处，后一个才看得到前一个的
      const { rows: [release] } = await client.query<{ created_by: string | null; reviewed_by: string | null; is_running: boolean }>(
        'SELECT created_by, reviewed_by, release_id = (SELECT release_id FROM app.active_run) AS is_running FROM app.rule_release WHERE release_id::text = $1 FOR UPDATE', [id]);
      const { created_by: createdBy, reviewed_by: reviewedBy, is_running: isRunning } = release!;
      if (isRunning) throw new Rejected(409, `发布 ${id} 正在运行，不能再改`);
      if (reviewedBy !== null || createdBy === null) throw new Rejected(409, `发布 ${id} 已经复核完了，不能再改`);
      if (createdBy === name) throw new Rejected(409, `这一份是${name}提交的，经办和复核不能是同一个人`);
      await write(client, name, changes);
      const { rows: passed } = await client.query<{ change_id: string }>("SELECT change_id FROM app.release_review WHERE release_id = $1 AND verdict = 'passed'", [id]);
      if (changes.every((c) => passed.some((p) => p.change_id === c.id))) await client.query('UPDATE app.rule_release SET reviewed_by = $2 WHERE release_id = $1', [id, name]);
    }));
    return detail(id);
  }

  return {
    list, detail,

    /** 检查，存成一个发布，再算每个客群、每个活动的人数会怎么变。有一步不成就都不算，不留下半个。 */
    async submit(operatorId: string): Promise<ReleaseDetail> {
      if (submitting) throw new Rejected(409, '有一份正在检查，等它做完再提交'); // 临时起的进程只有一套端口
      submitting = true;
      try {
        const id = await connected(async (client) => {
          const createdBy = await operatorNamed(client, operatorId);
          await running(client);
          const files = workingFiles(root);
          await refuseSaved(client, files);
          await checkFiles(client, spare, files, workingDocs(root));
          return inTransaction(client, async () => {
            const run = await activeRun(client, stack); // 事务结束之前不会切换，和谁比、照哪天算都定在这里
            const saved = await insertRelease(client, files, { createdBy, reviewedBy: null, against: run.releaseId });
            if (saved === null) {
              await refuseSaved(client, files);
              throw new Error('存不进去，却找不到内容相同的发布');
            }
            try {
              const old = await releasedFiles(client);
              const before = readingOf(old, await semanticsOf(spare, old), run.asOf);
              const counted = await temporaryRun(client, saved, run.asOf, spare, async (after, semantics): Promise<Counted> =>
                ({ campaigns: await countChanges(run, after), ...await segmentChanges(run, after, { before, after: readingOf(files, semantics, run.asOf) }) }));
              await client.query('UPDATE app.rule_release SET counts = $2 WHERE release_id = $1', [saved, JSON.stringify(counted)]);
            } finally {
              rmSync(join(spare.releases, String(saved)), { recursive: true, force: true });
            }
            return saved;
          });
        }).catch(explained('没有存成发布'));
        return await detail(String(id));
      } finally {
        submitting = false;
      }
    },

    /** 复核一处。 */
    async review(id: string, operatorId: string, changeId: string, { verdict, reason }: Pick<ReviewMark, 'verdict' | 'reason'>): Promise<ReleaseDetail> {
      return judge(id, operatorId, async (client, name, changes) => {
        if (!changes.some((c) => c.id === changeId)) throw new Rejected(404, '这个发布里没有这一处改动');
        await client.query(
          `INSERT INTO app.release_review (release_id, change_id, verdict, reason, reviewed_by) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (release_id, change_id) DO UPDATE SET verdict = excluded.verdict, reason = excluded.reason, reviewed_by = excluded.reviewed_by, reviewed_at = now()`,
          [id, changeId, verdict, reason, name]);
      });
    },

    /** 还没有表态的里面，不动到人的一次通过。动到人的、没有算过人数的，只能一处一处来；已经退回的不动。 */
    passRest: (id: string, operatorId: string): Promise<ReleaseDetail> => judge(id, operatorId, async (client, name, changes) => {
      const quiet = changes.filter((c) => c.review === null && c.moves?.length === 0);
      if (quiet.length === 0) throw new Rejected(409, '没有能一次通过的。会动到人的、没有算过人数的，要一处一处来');
      await client.query(
        `INSERT INTO app.release_review (release_id, change_id, verdict, reviewed_by) SELECT $1, unnest($2::text[]), 'passed', $3
         ON CONFLICT (release_id, change_id) DO NOTHING`, [id, quiet.map((c) => c.id), name]);
    }),

    /** 启用，回滚也是它。基准日沿用正在运行的。 */
    async activate(id: string, operatorId: string): Promise<Releases> {
      await connected(async (client) => {
        await operatorNamed(client, operatorId);
        const { id: releaseId } = await stored(client, id);
        const run = await running(client);
        if (run.releaseId === releaseId) throw new Rejected(409, `发布 ${id} 已经在运行`);
        await activate(client, releaseId, run.asOf, stack).catch(explained('没有切换成功，生效的仍是原来的发布'));
      });
      return list();
    },
  };
}
