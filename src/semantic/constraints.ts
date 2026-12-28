// shapes.ttl 里的约束：必填、枚举、取值范围。
import { FUSEKI_SPARQL } from '../config.ts';
import { select, shorten } from '../sparql.ts';

export type Constraint = {
  class: string;
  property: string;
  required: boolean;
  /** 允许的取值；没有限定时为空。 */
  oneOf: string[] | null;
  min: number | null;
  max: number | null;
};

export async function loadConstraints(endpoint = FUSEKI_SPARQL): Promise<Constraint[]> {
  const [rows, members] = await Promise.all([
    select(endpoint, `SELECT ?class ?property ?minCount ?min ?max WHERE {
      ?shape sh:targetClass ?class ; sh:property ?p . ?p sh:path ?property .
      OPTIONAL { ?p sh:minCount ?minCount } OPTIONAL { ?p sh:minInclusive ?min } OPTIONAL { ?p sh:maxInclusive ?max }
    } ORDER BY ?class ?property`),
    select(endpoint, `SELECT ?class ?property ?value WHERE {
      ?shape sh:targetClass ?class ; sh:property [ sh:path ?property ; sh:in/rdf:rest*/rdf:first ?value ]
    } ORDER BY ?value`),
  ]);
  return rows.map((r) => {
    const oneOf = members.filter((m) => m.class === r.class && m.property === r.property).map((m) => m.value!);
    return {
      class: shorten(r.class!),
      property: shorten(r.property!),
      required: Number(r.minCount ?? 0) > 0,
      oneOf: oneOf.length > 0 ? oneOf : null,
      min: r.min === undefined ? null : Number(r.min),
      max: r.max === undefined ? null : Number(r.max),
    };
  });
}
