// 词汇表：类和类闭包、属性、派生属性、枚举值，以及它们的中文标签和同义词。
import { FUSEKI_SPARQL } from '../config.ts';
import { select, shorten } from '../sparql.ts';
import { loadResources, type Resource } from './resources.ts';

export type Term = {
  name: string;
  label: string;
  synonyms: string[];
  comment: string | null;
  /** 属性取值的单位；类的是一条记录的量词。 */
  unit: string | null;
};

export type ClassTerm = Term & {
  /** 自己和全部上级。 */
  ancestors: string[];
  /** 自己和全部下级。 */
  descendants: string[];
  /** 具名客群的口径文件；别的类为空。 */
  definedIn: string | null;
  /** 产品类的必须披露语，自己没有写的照上级的。存款和信用卡没有，别的类也没有。 */
  disclosure: string | null;
  /** 活动类讲哪几类产品。不讲产品的活动类，和别的类，是空的。 */
  dealsIn: string[];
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
  /** 按取值称呼一条记录时的说法，{} 处是取值的标签，例如“{}触达”。 */
  recordName: string | null;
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
  unit: r.optional('unit'),
});

function derivation(r: Resource): PropertyTerm['derived'] {
  const from = r.optional('derivedFrom');
  if (from === null) return null;
  const by = DERIVATIONS.find((d) => d === r.required('derivation'));
  if (!by) throw new Error(`${r.name} 的推导方式不认识：${r.required('derivation')}`);
  return { from, by };
}

const byName = <T extends Term>(terms: T[]) => new Map(terms.map((t) => [t.name, t]));

export async function loadVocabulary(endpoint = FUSEKI_SPARQL): Promise<Vocabulary> {
  const [classes, closure, properties, enumValues] = await Promise.all([
    loadResources(endpoint, '?s a owl:Class .'),
    select(endpoint, 'SELECT ?sub ?sup WHERE { ?sub a owl:Class ; rdfs:subClassOf* ?sup . ?sup a owl:Class } ORDER BY ?sub ?sup'),
    loadResources(endpoint, 'VALUES ?type { owl:DatatypeProperty owl:ObjectProperty } ?s a ?type .'),
    loadResources(endpoint, '?s :valueOf ?property .'),
  ]);
  const pairs = closure.map(({ sub, sup }) => ({ sub: shorten(sub!), sup: shorten(sup!) }));
  const disclosures = new Map(classes.map((r) => [r.name, r.optional('productDisclosure')]));
  return {
    classes: byName(classes.map((r) => {
      const ancestors = pairs.filter((p) => p.sub === r.name).map((p) => p.sup);
      return {
        ...term(r),
        ancestors,
        descendants: pairs.filter((p) => p.sup === r.name).map((p) => p.sub),
        definedIn: r.optional('definedIn'),
        disclosure: [r.name, ...ancestors].map((name) => disclosures.get(name)).find((d) => typeof d === 'string') ?? null,
        dealsIn: r.all('dealsIn'),
      };
    })),
    properties: byName(properties.map((r) => ({
      ...term(r),
      kind: r.required('rdf:type') === 'owl:ObjectProperty' ? 'object' as const : 'data' as const,
      domain: r.optional('rdfs:domain'),
      range: r.optional('rdfs:range'),
      inverseOf: r.optional('owl:inverseOf'),
      derived: derivation(r),
      recordName: r.optional('recordName'),
    }))),
    // 几个属性可以共用一种取值，例如反馈结果和最后的答复里都有“采纳”，一个属性算一条
    enumValues: enumValues.flatMap((r) => r.all('valueOf').map((property) => ({ ...term(r), property, code: r.required('code') }))),
  };
}

/** 按中文说法找词汇：标签或同义词与它完全相同的类、属性、枚举值。 */
export function findTerms(vocabulary: Vocabulary, phrase: string): Term[] {
  return [...vocabulary.classes.values(), ...vocabulary.properties.values(), ...vocabulary.enumValues]
    .filter((t) => t.label === phrase || t.synonyms.includes(phrase));
}
