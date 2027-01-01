// 采纳和合并以后要写什么：现有的文件加上处置，得到改完的文件。约定见实施计划第 16 节的 M7“采纳以后”。
// 不碰磁盘，不查库。写得对不对由 write.ts 核对，这里只管往哪里加、加什么。
import { Document, isNode, isScalar, isSeq, parse, parseDocument, visit, type Pair, type Scalar } from 'yaml';
import type { Adoption, Disposal, ReviewedCandidate } from '../api.ts';
import type { Files } from '../engine/release.ts';
import { squeeze } from '../rules/compile.ts';
import { aggregatesIn, collapse, flawsOf } from '../rules/functions.ts';
import { parseRules } from '../rules/load.ts';
import { AGGREGATES, functionRule, type Call, type Condition, type FunctionRule, type Group, type Path, type Scalar as Value } from '../rules/schema.ts';
import type { Derivation } from '../semantic/vocabulary.ts';
import type { CandidateRecord, DocumentRecord, JudgedRule } from './candidate.ts';
import { addSynonym, BANK, bind, declare, MAPPING, readMaps, readStatements, type Declaration, type TableMap } from './ontology-text.ts';
import { computeOf, parametrize, shapeOf, slotsOf, slotValues, snake } from './rules.ts';

export type FunctionRecord = Extract<JudgedRule, { kind: 'function' }>;

/** 采纳或者合并了、还没有写的一条。 */
export type Choice = { id: string; content: CandidateRecord; disposal: Exclude<Disposal, { status: 'rejected' }> };
export type Binding = { table: string; property: string; target: { column: string } | { template: string } };
export type Composed = {
  files: Files;
  /** 要多出来的东西，写完拿它和读出来的本体核对。 */
  declared: Declaration[];
  bindings: Binding[];
  synonyms: { name: string; phrase: string }[];
  problems: string[];
};

/** 合并时加成同义词的说法。只有文档来的有，表名、列名和条件都不是中文说法。 */
export const phraseOf = (c: CandidateRecord): string | null => (c.source === 'documents' ? c.label : null);

/** 页面上的种类。文档来的类，写了上级的是下级类；值是另一类东西的属性，是关系。 */
export function kindOf(c: CandidateRecord): ReviewedCandidate['kind'] {
  if (c.source !== 'documents') return c.kind;
  if (c.kind === 'class') return c.of.length > 0 ? 'subclass' : 'class';
  return c.type === 'concept' ? 'relation' : c.kind;
}

// ---------- 名字 ----------

const SHAPES = {
  class: { pattern: /^[A-Z][A-Za-z0-9]*$/, hint: '类和客群的英文名用大驼峰，例如 TimeDeposit' },
  property: { pattern: /^[a-z][A-Za-z0-9]*$/, hint: '属性和关系的英文名用小驼峰，例如 openDate' },
  function: { pattern: /^[a-z][a-z0-9_]*$/, hint: '函数的英文名用小写字母、数字和下划线，例如 phone_contacts' },
};
const segmentFile = (name: string) => `rules/segments/${snake(name)}.yaml`;

/** 本体、函数、动作已经用掉的名字。 */
export const namesIn = (files: Files): Set<string> => new Set([
  ...Object.keys(files).filter((file) => file.endsWith('.ttl')).flatMap((file) => readStatements(files[file]!).map((s) => s.name)),
  ...Object.keys(files).flatMap((file) => /^(?:functions|actions)\/([^/]+)\.yaml$/.exec(file)?.[1] ?? []),
]);

/** 这个英文名为什么不能用。能用的返回空。 */
export function flawOfName(c: CandidateRecord, name: string, files: Files, taken = namesIn(files)): string | null {
  const kind = kindOf(c);
  if (c.source === 'tables' && c.kind === 'subclass') {
    if (name !== c.code) return `英文名要和数据里的取值一样，写 ${c.code}：绑定拿 ${c.table}.${c.column} 的取值当类名`;
  } else {
    const { pattern, hint } = SHAPES[kind === 'function' ? 'function' : ['class', 'subclass', 'segment'].includes(kind) ? 'class' : 'property'];
    if (!pattern.test(name)) return `${name === '' ? '没有写英文名' : `${name} 不能用`}。${hint}`;
  }
  if (taken.has(name) || (kind === 'segment' && segmentFile(name) in files)) return `${name} 已经有了，换一个英文名`;
  return null;
}

/** 为什么采纳不了，要人去改文件。能采纳的返回空。 */
export function obstacle(c: CandidateRecord, maps: TableMap[]): string | null {
  const isWhole = (seen: Record<string, number>[]) => seen.every((values) => Object.values(values).every(Number.isInteger));
  if (c.source === 'documents') return null;
  if (c.source === 'rules') return c.kind === 'function' && !isWhole(c.seen) ? '口径里填过小数，函数的参数现在只有整数一种' : null;
  if (c.kind === 'class') return `整张新表要改文件：主键怎么拼、哪几列要，写进 ${BANK} 和 ${MAPPING}`;
  const missing = (table: string) => (maps.some((m) => m.table === table) ? null : `${table} 这张表还没有进本体，先改 ${BANK} 和 ${MAPPING} 加上它`);
  const own = missing(c.table) ?? (c.kind === 'relation' && c.toTable !== null ? missing(c.toTable) : null);
  if (own !== null || c.kind !== 'subclass') return own;
  if (maps.find((m) => m.table === c.table)!.classColumn !== c.column) return `${MAPPING} 里没有拿 ${c.table}.${c.column} 的取值当类名，先改文件加上`;
  return /^[A-Za-z]\w*$/.test(c.code) ? null : `取值 ${c.code} 里有口径写不了的字符，当不了类名`;
}

// ---------- 写成 YAML，排版和手写的口径文件一样 ----------

const KEYS = ['link', 'path', 'is_a', 'where', 'op', 'value', 'value_from', 'quote'];
/** 抽取时字段照字母排过，换回手写的先后。 */
function arranged(part: unknown): unknown {
  if (Array.isArray(part)) return part.map(arranged);
  if (typeof part !== 'object' || part === null) return part;
  return Object.fromEntries(Object.entries(part).sort(([a], [b]) => KEYS.indexOf(a) - KEYS.indexOf(b)).map(([key, inner]) => [key, arranged(inner)]));
}
/** 只有常量的一层写成一行，和 src/rules/write.ts 同一种排法。 */
function yaml(value: object): string {
  const doc = new Document(value);
  visit(doc, {
    Map(_key, node) {
      node.flow = node.items.every(({ key, value: inner }: Pair) => isScalar(inner) || (key as Scalar).value === 'with' || (isSeq(inner) && inner.items.every(isScalar)));
    },
    Seq(_key, node) { node.flow = node.items.every(isScalar); },
    Pair(_key, pair) {
      const { key, value: inner } = pair as Pair<Scalar<string>, Scalar<string>>;
      if (key.value === 'quote' || (key.value === 'op' && /\W/.test(inner!.value))) inner!.type = 'QUOTE_DOUBLE';
    },
  });
  return doc.toString({ lineWidth: 0, flowCollectionPadding: false });
}

// ---------- 函数 ----------

/** 口径里直接写着的、算法一样的汇总，各在哪个文件的哪一条。 */
const writtenLike = (files: Files, { compute }: FunctionRecord): { file: string; path: Path; condition: Condition }[] =>
  Object.keys(files).filter((file) => file.startsWith('rules/')).sort().flatMap((file) => [...aggregatesIn(parse(files[file]!))]
    .filter(({ condition }) => shapeOf(computeOf(condition)) === shapeOf(compute)).map(({ path, condition }) => ({ file, path: path.slice(0, -1), condition })));

/** 两头都能换的，标签里分清是哪一头。 */
const ENDS: Record<string, string> = { _from: '，从', _to: '，到' };

export function functionOf(c: FunctionRecord, { name, label, comment }: Adoption, files: Files): FunctionRule {
  const written = writtenLike(files, c);
  const slots = slotsOf(c.compute).map(({ property, suffix, value }) => ({ property, suffix, param: String(value).slice(1) }));
  const uses = [...c.seen.map((seen) => slots.map((s) => seen[s.param]!)), ...written.map((w) => slotValues(computeOf(w.condition)) as number[])];
  const statements = readStatements(files[BANK]!);
  // 能填的范围照见过的写，要放宽由人改
  const params = Object.fromEntries(slots.map(({ property, suffix, param }, i) => {
    const values = uses.map((use) => use[i]!);
    return [param, { type: 'integer' as const, label: `${statements.find((s) => s.name === property)?.label ?? property}${ENDS[suffix] ?? ''}`, min: Math.min(...values), max: Math.max(...values) }];
  }));
  return {
    function: name, label, description: comment ?? '', on: 'Customer', ...(slots.length > 0 && { params }),
    // 照口径里原来写的先后，换成引用以后生成的查询才一个字不变
    compute: written[0] ? parametrize(computeOf(written[0].condition), c.compute) : arranged(c.compute) as FunctionRule['compute'],
  };
}
/** 这样写存不了发布的地方，例如标签里漏了参数。 */
export const flawsOfFunction = (rule: FunctionRule): string[] => {
  const parsed = functionRule.safeParse(rule);
  return parsed.success ? [...flawsOf(`functions/${rule.function}.yaml`, rule)].map((f) => f.message) : parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`);
};

/** 换掉 YAML 里的一条，前后的字都不动。 */
export function replaceAt(text: string, path: Path, next: string): string {
  const node = parseDocument(text).getIn(path, true);
  if (!isNode(node) || !node.range) throw new Error(`找不到 ${path.join('.')}`);
  const [start, end] = node.range;
  return `${text.slice(0, start)}${next}${text.slice(start + text.slice(start, end).trimEnd().length)}`;
}

/** 客群里的汇总要写成引用，不然存不了发布。条件的先后不同也认：客群是新加的，没有原来的查询要对得上。 */
function named(c: Condition, functions: FunctionRule[]): Condition | Call {
  if ('all' in c) return { ...c, all: c.all.map((item) => named(item, functions)) as Condition[] };
  if ('any' in c) return { ...c, any: c.any.map((item) => named(item, functions)) as Condition[] };
  const fn = AGGREGATES.find((f) => f in c);
  if (!fn) return c;
  const compute = computeOf(c);
  for (const { function: name, params = {}, compute: known } of functions) {
    if (shapeOf(known) !== shapeOf(compute)) continue;
    const [slots, values] = [slotValues(known), slotValues(compute) as number[]];
    const filled = Object.fromEntries(slots.flatMap((slot, i) => (typeof slot === 'string' ? [[slot.slice(1), values[i]!] as const] : [])));
    const fits = slots.every((slot, i) => (typeof slot === 'string' ? filled[slot.slice(1)] === values[i] : slot === values[i]));
    if (!fits || !Object.entries(params).every(([param, { min, max }]) => Number.isInteger(filled[param]) && filled[param]! >= min && filled[param]! <= max)) continue;
    const { op, value } = (c as unknown as Record<string, { op: Call['op']; value: Value }>)[fn]!;
    return { function: name, ...(Object.keys(filled).length > 0 && { with: filled }), op, value };
  }
  return c;
}

// ---------- 合在一起 ----------

const RANGES: Record<NonNullable<DocumentRecord['type']>, string | null> = {
  text: 'xsd:string', integer: 'xsd:integer', number: 'xsd:decimal', date: 'xsd:date', boolean: 'xsd:boolean', concept: null,
};
const UNITS: Record<Derivation, string> = { yearsSince: '年', monthsSince: '个月', daysSince: '天', daysUntil: '天' };

/** 出处写在声明上面。份数多的只写前几份。 */
function notesOf(c: CandidateRecord): string[] {
  if (c.source !== 'documents') return [];
  const shown = c.places.slice(0, 3).map(({ file, quote }) => `${file}：“${squeeze(quote)}”`);
  return c.places.length > 3 ? [...shown, `还有 ${c.places.length - 3} 份文档也写了`] : shown;
}

/** 别的要用到它的先加。 */
const STAGES: ReviewedCandidate['kind'][] = ['class', 'subclass', 'property', 'relation', 'inverse', 'derived', 'function', 'segment', 'synonym'];
const stageOf = ({ content, disposal }: Choice) => (disposal.status === 'merged' ? STAGES.length : STAGES.indexOf(kindOf(content)));

export function compose(before: Files, choices: Choice[]): Composed {
  const done: Composed = { files: { ...before }, declared: [], bindings: [], synonyms: [], problems: [] };
  const { files } = done;

  function write(d: Declaration, binding?: Binding): null {
    files[BANK] = declare(files[BANK]!, d);
    done.declared.push(d);
    if (binding) {
      files[MAPPING] = bind(files[MAPPING]!, binding.table, binding.property, binding.target);
      done.bindings.push(binding);
    }
    return null;
  }

  /** 加一条。现在还加不了的返回原因，等别的加完再试。 */
  function add({ content: c, disposal }: Choice): string | null {
    const [statements, maps] = [readStatements(files[BANK]!), readMaps(files[MAPPING]!)];
    const isClass = (name: string) => statements.some((s) => s.kind === 'class' && s.name === name);
    if (disposal.status === 'merged') {
      const phrase = phraseOf(c)!;
      const into = statements.find((s) => s.kind !== 'other' && s.name === disposal.into);
      if (!into) return `“${phrase}”要并进 ${disposal.into}，本体里没有它`;
      if (into.label === phrase || into.synonyms.includes(phrase)) return `${into.label}已经有“${phrase}”这个说法了`;
      files[BANK] = addSynonym(files[BANK]!, into.name, phrase);
      done.synonyms.push({ name: into.name, phrase });
      return null;
    }

    const { name, label, comment, parent } = disposal.adoption;
    const refuse = (reason: string) => `${label}（${name}）：${reason}`;
    const flaw = obstacle(c, maps) ?? flawOfName(c, name, files);
    if (flaw !== null) return refuse(flaw);
    if (parent !== null && !isClass(parent)) return refuse(`本体里没有 ${parent} 这个类，先采纳它，或者另选一个`);
    const term = { name, label, comment, notes: notesOf(c) };
    const property = { ...term, unit: null, inverseOf: null, derived: null };

    if (c.source === 'documents') {
      if (c.kind === 'class') return write({ ...term, kind: 'class', parent, definedIn: null });
      return write({ ...property, kind: c.type === 'concept' ? 'object' : 'data', domain: parent!, range: RANGES[c.type!] });
    }
    if (c.source === 'rules') {
      if (c.kind === 'function') {
        const rule = functionOf(c, disposal.adoption, files);
        for (const { file, path, condition } of writtenLike(files, c)) {
          const call = collapse(condition, [{ file, rule, locate: () => ({ line: null, at: '' }) }]);
          if ('function' in call) files[file] = replaceAt(files[file]!, path, yaml(call).trimEnd());
        }
        files[`functions/${name}.yaml`] = yaml(rule);
        return null;
      }
      const functions = parseRules(Object.fromEntries(Object.entries(files).filter(([file]) => file.startsWith('functions/')))).functions.map((f) => f.rule);
      const when = named(arranged(c.when) as Condition, functions);
      const group = 'all' in when || 'any' in when ? when as Group : { all: [when] };
      files[segmentFile(name)] = yaml({ segment: name, version: 1, subject: 'Customer', when: group });
      return write({ ...term, kind: 'class', parent: 'Customer', definedIn: segmentFile(name) });
    }

    if (c.kind === 'class') return null; // 整张新表，上面已经拦下
    const own = maps.find((m) => m.table === c.table)!;
    /** 这一列绑给了哪个属性或关系。 */
    const bound = own.bound.find((b) => b.column === c.column)?.property;
    switch (c.kind) {
      case 'subclass': return write({ ...term, kind: 'class', parent, definedIn: null });
      case 'property': return write({ ...property, kind: 'data', domain: own.class, range: c.type }, { table: c.table, property: name, target: { column: c.column } });
      case 'relation': {
        const target = maps.find((m) => m.table === c.toTable)!;
        const template = target.template.replace(/\{\w+\}/, `{${c.column}}`);
        return write({ ...property, kind: 'object', domain: own.class, range: target.class }, { table: c.table, property: name, target: { template } });
      }
      case 'inverse': {
        const relation = statements.find((s) => s.name === bound);
        if (!relation?.range) return refuse(`${c.table}.${c.column} 还不是关系，先采纳 ${c.relation}`);
        return write({ ...property, kind: 'object', domain: relation.range, range: own.class, inverseOf: relation.name });
      }
      case 'derived':
        if (bound === undefined) return refuse(`${c.table}.${c.column} 还不是属性，先采纳 ${c.from}`);
        return write({ ...property, kind: 'data', domain: own.class, range: 'xsd:integer', unit: UNITS[c.by], derived: { from: bound, by: c.by } });
    }
  }

  // 上级、关系也可以是这一次一起采纳的，所以一轮一轮加，直到加不动
  let pending = choices.toSorted((a, b) => stageOf(a) - stageOf(b));
  for (;;) {
    const tried = pending.map((choice) => ({ choice, reason: add(choice) }));
    const left = tried.filter((t) => t.reason !== null);
    if (left.length === 0 || left.length === pending.length) return { ...done, problems: left.map((t) => t.reason!) };
    pending = left.map((t) => t.choice);
  }
}

