// 词汇表：类和类闭包、属性、派生属性、枚举值，以及它们的中文标签和同义词。
import { FUSEKI_SPARQL } from '../config.ts';
import { select, shorten } from '../sparql.ts';
import { loadResources, type Resource } from './resources.ts';

export type Term = { name: string; label: string; synonyms: string[]; comment: string | null };

export type ClassTerm = Term & {
  /** 自己和全部上级。 */
  ancestors: string[];
  /** 自己和全部下级。 */
  descendants: string[];
  /** 具名客群的口径文件；别的类为空。 */
  definedIn: string | null;
};

const DERIVATIONS = ['yearsSince', 'daysUntil', 'daysSince', 'monthsSince'] as const;
export type Derivation = (typeof DERIVATIONS)[number];

export type PropertyTerm = Term & {
  kind: 'data' | 'object';
  domain: string | null;
  range: string | null;
  /** 从客户出发的属性（holds）对应哪个有绑定的属性（heldBy）。 */
  inverseOf: string | null;
  /** 派生属性从哪个基础属性、按哪种方式推导；基础属性为空。 */
  derived: { from: string; by: Derivation } | null;
};

/** 枚举值。code 是数据列里实际存的值。 */
export type EnumTerm = Term & { property: string; code: string };

export type Vocabulary = {
  classes: Map<string, ClassTerm>;
  properties: Map<string, PropertyTerm>;
  enumValues: EnumTerm[];
};

const term = (r: Resource): Term => ({
  name: r.name,
  label: r.required('rdfs:label'),
  synonyms: r.all('skos:altLabel'),
  comment: r.optional('rdfs:comment'),
});

function derivation(r: Resource): PropertyTerm['derived'] {
  const from = r.optional('derivedFrom');
  if (from === null) return null;
  const by = DERIVATIONS.find((d) => d === r.required('derivation'));
  if (!by) throw new Error(`${r.name} 的推导方式不认识：${r.required('derivation')}`);
  return { from, by };
}

const byName = <T extends Term>(terms: T[]) => new Map(terms.map((t) => [t.name, t]));

export async function loadVocabulary(): Promise<Vocabulary> {
  const [classes, closure, properties, enumValues] = await Promise.all([
    loadResources('?s a owl:Class .'),
    select(FUSEKI_SPARQL, 'SELECT ?sub ?sup WHERE { ?sub a owl:Class ; rdfs:subClassOf* ?sup . ?sup a owl:Class } ORDER BY ?sub ?sup'),
    loadResources('VALUES ?type { owl:DatatypeProperty owl:ObjectProperty } ?s a ?type .'),
    loadResources('?s :valueOf ?property .'),
  ]);
  const pairs = closure.map(({ sub, sup }) => ({ sub: shorten(sub!), sup: shorten(sup!) }));
  return {
    classes: byName(classes.map((r) => ({
      ...term(r),
      ancestors: pairs.filter((p) => p.sub === r.name).map((p) => p.sup),
      descendants: pairs.filter((p) => p.sup === r.name).map((p) => p.sub),
      definedIn: r.optional('definedIn'),
    }))),
    properties: byName(properties.map((r) => ({
      ...term(r),
      kind: r.required('rdf:type') === 'owl:ObjectProperty' ? 'object' as const : 'data' as const,
      domain: r.optional('rdfs:domain'),
      range: r.optional('rdfs:range'),
      inverseOf: r.optional('owl:inverseOf'),
      derived: derivation(r),
    }))),
    enumValues: enumValues.map((r) => ({ ...term(r), property: r.required('valueOf'), code: r.required('code') })),
  };
}

/** 按中文说法找词汇：标签或同义词与它完全相同的类、属性、枚举值。 */
export function findTerms(vocabulary: Vocabulary, phrase: string): Term[] {
  return [...vocabulary.classes.values(), ...vocabulary.properties.values(), ...vocabulary.enumValues]
    .filter((t) => t.label === phrase || t.synonyms.includes(phrase));
}
