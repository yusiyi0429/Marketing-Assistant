// 一条候选口径能不能用：照它写一条最小的条件，交给编译器去试。编译器的规矩不在这里再写一遍。
// 口径从客户写起，所以先找从客户走到这个类要经过哪几条关系。
import { DATA_NS } from '../config.ts';
import { termsIn } from '../platform/definitions.ts';
import { compileRules, TYPES } from '../rules/compile.ts';
import { RuleProblems, showPath, type RuleSet } from '../rules/load.ts';
import type { Condition } from '../rules/schema.ts';
import type { Node } from '../rules/tree.ts';
import { boundNames, hasData, type TableBinding } from '../semantic/bindings.ts';
import type { Semantics } from '../semantic/semantics.ts';
import type { ClassTerm, PropertyTerm, Term } from '../semantic/vocabulary.ts';
import type { InOntology, InRules, TableCandidate } from './candidate.ts';

const CUSTOMER = 'Customer';
/** 临时客群的名字，本体里不会有。 */
const PROBE = '?';

/** 把一条条件当成一个客群去编译。条件里引用客群的，要给出现有客群的口径 defined。不通过的抛 RuleProblems。 */
export function compileCondition(condition: Condition, semantics: Semantics, defined: RuleSet['segments'] = []): Node {
  const { vocabulary } = semantics;
  const named = (name: string): Term => ({ name, label: name, synonyms: [], comment: null, unit: null });
  // 没有给口径的客群当成普通的类，不然编译器会要它们的口径文件
  const isDefined = (name: string) => defined.some((s) => s.rule.segment === name);
  const classes = new Map([...vocabulary.classes].map(([name, c]): [string, ClassTerm] => [name, isDefined(name) ? c : { ...c, definedIn: null }]));
  classes.set(PROBE, { ...named(PROBE), ancestors: [PROBE, CUSTOMER], descendants: [PROBE], definedIn: PROBE, disclosure: null, dealsIn: [] });
  const { segments } = compileRules({
    functions: [], campaigns: [], policies: [],
    segments: [...defined, { file: PROBE, rule: { segment: PROBE, version: 1, subject: CUSTOMER, when: { all: [condition] } }, locate: (path) => ({ line: null, at: showPath(path) }) }],
  }, { ...semantics, vocabulary: { ...vocabulary, classes }, campaigns: [], policies: [] }, undefined, semantics.campaigns);
  return (segments.at(-1)!.definition as Extract<Node, { items: Node[] }>).items[0]!;
}

/** 没有对上的候选都先并进一份副本。names 是候选的名字在副本里叫什么：对上的用本体的名字，和本体撞名的用 id。 */
function adopted(candidates: TableCandidate[], inOntology: Map<string, InOntology>, semantics: Semantics): { semantics: Semantics; names: Map<string, string> } {
  const { vocabulary } = semantics;
  const isTaken = (name: string) => vocabulary.classes.has(name) || vocabulary.properties.has(name);
  const names = new Map(candidates.map((c) => [c.name, inOntology.get(c.id)?.name ?? (isTaken(c.name) ? c.id : c.name)]));
  const nameOf = (name: string) => names.get(name)!;
  const classes = new Map(vocabulary.classes);
  const properties = new Map(vocabulary.properties);
  const bindings = semantics.bindings.map((b): TableBinding => ({ ...b, columns: new Map(b.columns), links: new Map(b.links) }));

  for (const c of candidates) {
    if (inOntology.get(c.id)) continue;
    const name = nameOf(c.name);
    const term = { name, label: c.name, synonyms: [], comment: null, unit: null };
    const add = (p: Pick<PropertyTerm, 'kind' | 'domain' | 'range'> & Partial<PropertyTerm>) => properties.set(name, { ...term, inverseOf: null, derived: null, recordName: null, ...p });
    const binding = () => bindings.find((b) => b.table === c.table)!; // 类在前，它的列在后
    switch (c.kind) {
      case 'class':
        classes.set(name, { ...term, ancestors: [name], descendants: [name], definedIn: null, disclosure: null, dealsIn: [] });
        bindings.push({ class: name, table: c.table, key: null, columns: new Map(), links: new Map(), classColumn: null });
        break;
      case 'subclass':
        classes.set(name, { ...term, ancestors: [name, ...classes.get(nameOf(c.parent))!.ancestors], descendants: [name], definedIn: null, disclosure: null, dealsIn: [] });
        break;
      case 'property':
        add({ kind: 'data', domain: nameOf(c.of), range: c.type });
        binding().columns.set(name, c.column);
        break;
      case 'relation':
        add({ kind: 'object', domain: nameOf(c.of), range: nameOf(c.to) });
        binding().links.set(name, `${DATA_NS}${nameOf(c.to)}/{${c.column}}`);
        break;
      case 'inverse': add({ kind: 'object', domain: CUSTOMER, range: nameOf(c.to), inverseOf: nameOf(c.relation) }); break;
      case 'derived': add({ kind: 'data', domain: nameOf(c.of), range: 'xsd:integer', derived: { from: nameOf(c.from), by: c.by } });
    }
  }
  return { semantics: { ...semantics, vocabulary: { ...vocabulary, classes, properties }, bindings }, names };
}

/** 从客户走到一个类，或者走到它的上级，要经过哪几条取得到数据的关系。最短的一条，不再绕回客户。 */
function pathTo(cls: string, { vocabulary: { classes, properties }, bindings }: Semantics): { path: PropertyTerm[]; at: string } | null {
  const target = classes.get(cls);
  const bound = boundNames(bindings);
  const links = [...properties.values()].filter((p) => p.kind === 'object' && p.range !== null && p.range !== CUSTOMER && hasData(p, bound));
  const reached: { path: PropertyTerm[]; at: string }[] = [{ path: [], at: CUSTOMER }];
  for (const step of reached) { // 边走边往后加，先到的先看
    if (target?.ancestors.includes(step.at)) return step;
    for (const link of links) {
      if (classes.get(step.at)!.ancestors.includes(link.domain!) && !reached.some((r) => r.at === link.range)) reached.push({ path: [...step.path, link], at: link.range! });
    }
  }
  return null;
}

/** 照一个类或者属性写一条最小的条件。写不出来的说明原因。 */
function probe(name: string, ontology: Semantics, all: Semantics): { condition: Condition } | { reason: string } {
  const { vocabulary: { classes, properties }, constraints } = all;
  const bound = boundNames(all.bindings);

  /** 拿一个合法的值去比。 */
  function comparison(p: PropertyTerm): Condition {
    const { oneOf, min, max } = constraints.find((k) => k.class === p.domain && k.property === p.name) ?? { oneOf: null, min: null, max: null };
    const byType: Record<string, string | number | boolean> = { 'xsd:date': '2000-01-01', 'xsd:boolean': true, 'xsd:string': 'x' };
    return { path: p.name, op: '=', value: oneOf?.[0] ?? byType[p.range!] ?? min ?? max ?? 0 };
  }
  /** 这个类的记录上随便哪一条写得出来的条件。本体里有的排在前面。 */
  function anyOn(cls: string): Condition | null {
    const own = [...properties.values()].filter((p) => classes.get(cls)!.ancestors.includes(p.domain!) && hasData(p, bound));
    const value = own.find((p) => p.kind === 'data' && p.range! in TYPES);
    if (value) return comparison(value);
    const link = own.find((p) => p.kind === 'object' && bound.has(p.name) && p.range !== null && p.range !== CUSTOMER);
    return link ? { path: link.name, is_a: link.range! } : null;
  }
  const through = (path: PropertyTerm[], inner: Condition): Condition =>
    path.reduceRight((where, link): Condition => ({ exists: { link: link.name, where: { all: [where] } } }), inner);

  function on(cls: string, write: (found: { path: PropertyTerm[]; at: string }) => Condition | null): ReturnType<typeof probe> {
    // 本体里走得通的先走，免得多要别的候选
    const found = pathTo(cls, ontology) ?? pathTo(cls, all);
    const label = classes.get(cls)!.label;
    if (!found) return { reason: `从客户出发走不到${label}` };
    const condition = write(found);
    return condition ? { condition } : { reason: `${label}上没有写得进条件的属性` };
  }

  const property = properties.get(name);
  if (!property) {
    return on(name, ({ path, at }) => {
      const last = path.at(-1);
      if (last && bound.has(last.name)) return through(path.slice(0, -1), { path: last.name, is_a: name });
      const inner = at === name ? anyOn(name) : { is_a: name };
      return inner && through(path, inner);
    });
  }
  if (property.kind === 'data' && !(property.range! in TYPES)) return { reason: '口径里没有带时刻的类型' };
  // 指向客户的，口径从客户那一头写
  if (property.kind === 'object' && property.range === CUSTOMER && bound.has(name)) {
    const inverse = [...properties.values()].find((p) => p.inverseOf === name);
    return inverse ? probe(inverse.name, ontology, all) : { reason: '没有从客户出发的方向' };
  }
  return on(property.domain!, ({ path }) => {
    if (property.kind === 'data') return through(path, comparison(property));
    if (bound.has(name)) return through(path, { path: name, is_a: property.range! });
    const inner = anyOn(property.range!);
    return inner && through([...path, property], inner);
  });
}

/** 表结构来的每一条，口径能不能用。usersOf 是本体里的一个名字现在有谁在用。 */
export function usabilityOf(candidates: TableCandidate[], inOntology: Map<string, InOntology>, ontology: Semantics, usersOf: (name: string) => string[]): Map<string, InRules> {
  const { semantics: all, names } = adopted(candidates, inOntology, ontology);
  /** 副本里的名字到候选的名字，只有还没有采纳的。 */
  const pending = new Map(candidates.filter((c) => !inOntology.get(c.id)).map((c) => [names.get(c.name)!, c.name]));

  return new Map(candidates.map((c): [string, InRules] => {
    const name = names.get(c.name)!;
    const users = pending.has(name) ? [] : usersOf(name);
    if (users.length > 0) return [c.id, { status: 'used', by: users }];
    const tried = probe(name, ontology, all);
    if ('reason' in tried) return [c.id, { status: 'blocked', reason: tried.reason }];
    try {
      const terms = new Set(termsIn(compileCondition(tried.condition, all)));
      const needs = [...terms].filter((term) => term !== name && pending.has(term)).map((term) => pending.get(term)!);
      return [c.id, needs.length === 0 && !pending.has(name) ? { status: 'usable' } : { status: 'after_adoption', needs }];
    } catch (e) {
      if (!(e instanceof RuleProblems)) throw e;
      return [c.id, { status: 'blocked', reason: e.problems.map((p) => p.message).join('；') }];
    }
  }));
}
