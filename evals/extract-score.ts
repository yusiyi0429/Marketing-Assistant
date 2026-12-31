// 从文档抽的候选，和手写的本体比。几遍都抽到的先并成一条。
// 只认字面：名字是本体里的标签、同义词，或者 extract-aliases.ts 里写着的说法才算对上。对不上的不等于错，要人看。
import type { ActivityDoc } from '../src/agents/draft-check.ts';
import type { Judged, TableCandidate } from '../src/extract/candidate.ts';
import type { DocumentCandidate, DocumentRun, Names } from '../src/extract/documents.ts';
import type { Semantics } from '../src/semantic/semantics.ts';
import type { ClassTerm, PropertyTerm, Term } from '../src/semantic/vocabulary.ts';
import { AFTER, BEFORE } from './extract-aliases.ts';

export type Kind = DocumentCandidate['kind'];
export type Merged = {
  kind: Kind;
  label: string;
  /** 类的上级，属性和同义词挂在什么上。几遍写得不一样的，多的在前。 */
  of: string[];
  definition: string | null;
  /** 每份文档留一句。doc 是第几份，从 1 数起。 */
  places: { doc: number; quote: string }[];
  /** 几遍抽到。 */
  times: number;
};
export type Match = {
  name: string; label: string;
  /** 靠什么对上的：标签或同义词，事先写好的说法，看过结果补的说法。 */
  by: 'word' | 'before' | 'after';
};
export type JudgedDocument = Merged & {
  /** expected 该由文档抽到；known 本体里有，表结构已经给了；extra 本体里没有。 */
  status: 'expected' | 'known' | 'extra';
  matches: Match[];
  differences: string[];
};
export type Expected = {
  kind: Kind; name: string; label: string;
  /** 文档里有没有同样的字。没有的要概括才说得出来。 */
  literal: boolean;
  found: Match['by'] | null;
  times: number;
};

const most = (values: string[]) => [...Map.groupBy(values, (v) => v)].sort(([, a], [, b]) => b.length - a.length).map(([v]) => v);

export function merge(runs: DocumentRun[]): Merged[] {
  const all = runs.flatMap((r, run) => (r.candidates ?? []).map((c) => ({ c, run })));
  // 同一个叫法说的是不同的东西，算两条
  const keyOf = (c: DocumentCandidate) => (c.kind === 'synonym' ? `${c.kind}:${c.phrase}:${c.of}` : `${c.kind}:${c.label}`);
  return [...Map.groupBy(all, ({ c }) => keyOf(c)).values()].map((group): Merged => {
    const { c } = group[0]!;
    return {
      kind: c.kind, label: c.kind === 'synonym' ? c.phrase : c.label, definition: c.kind === 'synonym' ? null : c.definition,
      of: most(group.flatMap(({ c: k }) => (k.kind === 'class' ? k.parent ?? [] : k.of))),
      places: [...Map.groupBy(group.flatMap(({ c: k }) => k.quotes), (q) => q.doc).values()].map((same) => same[0]!),
      times: new Set(group.map((g) => g.run)).size,
    };
  });
}

export function scoreDocuments(runs: DocumentRun[], docs: ActivityDoc[], tables: Judged<TableCandidate>[], { vocabulary: { classes, properties, enumValues }, bindings }: Semantics) {
  const terms: Term[] = [...classes.values(), ...properties.values(), ...enumValues];
  const bound = new Set(bindings.map((b) => b.class));
  // 表结构那一路给不出来的，才该由文档给。产品的几种表里也有，文档里看得出上下级，所以也算
  const isExpected = (t: Term): boolean => {
    const cls = classes.get(t.name);
    return cls ? !bound.has(cls.name) : ['Campaign', 'Policy'].includes(properties.get(t.name)?.domain ?? '') || t.name === 'suitableFor';
  };
  const matchesOf = (label: string): Match[] => terms.flatMap((t): Match[] => {
    const by = t.label === label || t.synonyms.includes(label) ? 'word' : BEFORE[t.name]?.includes(label) ? 'before' : AFTER[t.name]?.includes(label) ? 'after' : null;
    return by === null ? [] : [{ name: t.name, label: t.label, by }];
  });
  /** 表名、表名.列名，或者中文名，在本体里是什么。 */
  const resolve = (ref: string): string[] => {
    const at = tables.find((c) => (c.kind === 'class' ? c.table : c.kind === 'property' || c.kind === 'relation' ? `${c.table}.${c.column}` : '') === ref);
    // 产品分类那一列没有单独的属性，说它就是说产品
    return at ? (at.ontology ? [at.ontology.name] : []) : ref === 'product.product_class' ? ['Product'] : matchesOf(ref).map((m) => m.name);
  };
  const labelOf = (name: string) => terms.find((t) => t.name === name)?.label ?? name;
  const directParent = (c: ClassTerm) => c.ancestors.find((a) => a !== c.name && classes.get(a)!.ancestors.length === c.ancestors.length - 1) ?? null;

  function differencesOf(c: Merged, term: string): string[] {
    const refs = c.of.flatMap(resolve);
    const said = c.of.join('、') || '没有写';
    const cls = classes.get(term);
    if (cls && c.kind === 'class') {
      const parent = directParent(cls);
      return parent === null ? (c.of.length === 0 ? [] : [`上级：抽出来是${said}，本体里没有上级`]) : refs[0] === parent ? [] : [`上级：抽出来是${said}，本体里是${labelOf(parent)}`];
    }
    const property: PropertyTerm | undefined = properties.get(term);
    if (property && c.kind === 'property') return property.domain !== null && refs[0] !== property.domain ? [`属于：抽出来是${said}，本体里是${labelOf(property.domain)}`] : [];
    return [`种类：抽出来是${c.kind === 'class' ? '类' : '属性'}，本体里是${cls ? '类' : property ? '属性' : '取值'}`];
  }

  const judged = merge(runs).map((c): JudgedDocument => {
    const matches = matchesOf(c.label);
    if (c.kind === 'synonym') {
      const targets = c.of.flatMap(resolve);
      const same = matches.filter((m) => targets.includes(m.name));
      if (same.length > 0) return { ...c, status: 'expected', matches: same, differences: [] };
      return { ...c, status: 'extra', matches: [], differences: matches.length > 0 ? [`本体里“${c.label}”说的是${matches.map((m) => m.label).join('、')}`] : [] };
    }
    if (matches.length === 0) return { ...c, status: 'extra', matches, differences: [] };
    const status = matches.some((m) => isExpected(terms.find((t) => t.name === m.name)!)) ? 'expected' : 'known';
    return { ...c, status, matches, differences: matches.flatMap((m) => differencesOf(c, m.name)) };
  }).sort((a, b) => b.times - a.times || b.places.length - a.places.length);

  const everything = docs.map((d) => d.text).join('\n').replace(/\s+/g, '');
  const appears = (phrase: string) => everything.includes(phrase.replace(/\s+/g, ''));
  const rank = { word: 0, before: 1, after: 2 };
  const foundBy = (kinds: Kind[], name: string, label?: string): Pick<Expected, 'found' | 'times'> => {
    const hits = judged.filter((c) => kinds.includes(c.kind) && (label === undefined || c.label === label) && c.matches.some((m) => m.name === name));
    const found = hits.flatMap((c) => c.matches).filter((m) => m.name === name).map((m) => m.by).sort((a, b) => rank[a] - rank[b])[0] ?? null;
    return { found, times: runs.filter((r) => (r.candidates ?? []).some((c) => hits.some((h) => h.kind === c.kind && h.label === (c.kind === 'synonym' ? c.phrase : c.label)))).length };
  };
  const expected: Expected[] = [
    ...terms.filter((t) => isExpected(t) && !enumValues.some((e) => e.name === t.name)).map((t): Expected => {
      const kind = classes.has(t.name) ? 'class' : 'property';
      return { kind, name: t.name, label: t.label, literal: [t.label, ...t.synonyms].some(appears), ...foundBy(['class', 'property'], t.name) };
    }),
    // 同义词只算文档里出现过的，没出现过的抽不到
    ...[...classes.values(), ...properties.values()].flatMap((t) => t.synonyms.filter(appears).map((phrase): Expected => ({
      kind: 'synonym', name: t.name, label: phrase, literal: true, ...foundBy(['class', 'property', 'synonym'], t.name, phrase),
    }))),
  ];
  return { judged, expected };
}

export type NameScore = { at: string; proposed: string | null; label: string; synonyms: string[]; same: boolean };
/** 表和列的中文名，和本体里绑着它的那个标签比。 */
export function scoreNames(names: Names, tables: Judged<TableCandidate>[], { vocabulary: { classes, properties } }: Pick<Semantics, 'vocabulary'>): NameScore[] {
  return tables.flatMap((c) => {
    if ((c.kind !== 'class' && c.kind !== 'property' && c.kind !== 'relation') || c.ontology === null) return [];
    const at = c.kind === 'class' ? c.table : `${c.table}.${c.column}`;
    const { label, synonyms } = (classes.get(c.ontology.name) ?? properties.get(c.ontology.name))!;
    const proposed = (c.kind === 'class' ? names.tables : names.columns)[at] ?? null;
    return [{ at, proposed, label, synonyms, same: proposed !== null && [label, ...synonyms].includes(proposed) }];
  });
}
