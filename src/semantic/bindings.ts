// 绑定：每个类对应哪张表，属性对应哪一列。只读 mapping.ttl 里实际用到的几种 R2RML 写法。
import { FUSEKI_SPARQL, NS } from '../config.ts';
import { select, shorten } from '../sparql.ts';
import type { PropertyTerm } from './vocabulary.ts';

export type TableBinding = {
  class: string;
  table: string;
  /** 主键那一列，取自主语的模板。主键不止一列的为空。 */
  key: string | null;
  /** 数据属性 → 列名。 */
  columns: Map<string, string>;
  /** 对象属性 → 目标 IRI 的模板。 */
  links: Map<string, string>;
  /** 具体类名取自哪一列；没有这种写法的表为空。 */
  classColumn: string | null;
};

/** 模板里填的是哪几列。 */
const columnsIn = (template: string): string[] => [...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!);

/** 一个属性写在哪一列。对象属性取模板里的那一列。没有绑定的为空。 */
export const columnOf = ({ columns, links }: TableBinding, property: string): string | null =>
  columns.get(property) ?? columnsIn(links.get(property) ?? '')[0] ?? null;

/** 有绑定的全部属性名。 */
export const boundNames = (bindings: TableBinding[]): Set<string> => new Set(bindings.flatMap((b) => [...b.columns.keys(), ...b.links.keys()]));

/** 取得到数据的属性：自己有绑定，或者反方向的那个、派生用的基础属性有绑定。 */
export const hasData = (property: PropertyTerm, bound: Set<string>): boolean =>
  [property.name, property.inverseOf, property.derived?.from].some((name) => name && bound.has(name));

export async function loadBindings(endpoint = FUSEKI_SPARQL): Promise<TableBinding[]> {
  const [maps, columns, templates] = await Promise.all([
    select(endpoint, 'SELECT ?map ?class ?table ?subject WHERE { ?map rr:logicalTable/rr:tableName ?table ; rr:subjectMap [ rr:class ?class ; rr:template ?subject ] } ORDER BY ?table'),
    select(endpoint, 'SELECT ?map ?property ?column WHERE { ?map rr:predicateObjectMap [ rr:predicate ?property ; rr:objectMap/rr:column ?column ] } ORDER BY ?property'),
    select(endpoint, 'SELECT ?map ?property ?template WHERE { ?map rr:predicateObjectMap [ rr:predicate ?property ; rr:objectMap/rr:template ?template ] } ORDER BY ?property'),
  ]);
  return maps.map(({ map, class: cls, table, subject }) => {
    const keys = columnsIn(subject!);
    const own = templates.filter((t) => t.map === map).map((t) => ({ property: shorten(t.property!), template: t.template! }));
    const type = own.find((t) => t.property === 'rdf:type');
    const classColumn = type ? /^\{(\w+)\}$/.exec(type.template.replace(NS, ''))?.[1] : null;
    if (classColumn === undefined) throw new Error(`${table} 的类名模板不认识：${type!.template}`);
    return {
      class: shorten(cls!),
      table: table!,
      key: keys.length === 1 ? keys[0]! : null,
      columns: new Map(columns.filter((c) => c.map === map).map((c) => [shorten(c.property!), c.column!])),
      links: new Map(own.filter((t) => t !== type).map((t) => [t.property, t.template])),
      classColumn,
    };
  });
}
