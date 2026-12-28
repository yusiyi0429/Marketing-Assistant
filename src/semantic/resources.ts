import { FUSEKI_SPARQL } from '../config.ts';
import { select, shorten } from '../sparql.ts';

/** 语义层里的一个资源：名字和它的全部属性值。 */
export class Resource {
  readonly name: string;
  readonly #values = new Map<string, string[]>();

  constructor(name: string) {
    this.name = name;
  }

  add(property: string, value: string): void {
    this.#values.set(property, [...this.all(property), value]);
  }

  all(property: string): string[] {
    return this.#values.get(property) ?? [];
  }

  optional(property: string): string | null {
    const values = this.all(property);
    if (values.length > 1) throw new Error(`${this.name} 的 ${property} 应当只有一个值，实际有 ${values.length} 个`);
    return values[0] ?? null;
  }

  required(property: string): string {
    const value = this.optional(property);
    if (value === null) throw new Error(`${this.name} 缺 ${property}`);
    return value;
  }
}

/** 取一批资源的全部属性，按名字排序。pattern 是约束 ?s 的 SPARQL 片段。 */
export async function loadResources(pattern: string): Promise<Resource[]> {
  const rows = await select(FUSEKI_SPARQL, `SELECT DISTINCT ?s ?p ?o WHERE { ${pattern} ?s ?p ?o } ORDER BY ?s ?p ?o`);
  const resources = new Map<string, Resource>();
  for (const { s, p, o } of rows) {
    const name = shorten(s!);
    if (!resources.has(name)) resources.set(name, new Resource(name));
    resources.get(name)!.add(shorten(p!), shorten(o!));
  }
  return [...resources.values()];
}
