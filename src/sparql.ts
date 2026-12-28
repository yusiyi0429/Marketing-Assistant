// 向 Fuseki 或 Ontop 发 SELECT。两个端点用的是同一套协议。
import { NS } from './config.ts';

const NAMESPACES: Record<string, string> = {
  '': NS,
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
  owl: 'http://www.w3.org/2002/07/owl#',
  xsd: 'http://www.w3.org/2001/XMLSchema#',
  skos: 'http://www.w3.org/2004/02/skos/core#',
  sh: 'http://www.w3.org/ns/shacl#',
  rr: 'http://www.w3.org/ns/r2rml#',
};

const PREFIXES = Object.entries(NAMESPACES).map(([prefix, iri]) => `PREFIX ${prefix}: <${iri}>\n`).join('');

/** 一行结果，值都是字符串。没有绑定的变量不在里面。 */
export type Row = Record<string, string>;

/** 查询里不用写前缀声明。 */
export async function select(endpoint: string, query: string): Promise<Row[]> {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/sparql-query', accept: 'application/sparql-results+json' },
    body: PREFIXES + query,
  });
  if (!res.ok) throw new Error(`SPARQL 查询失败，HTTP ${res.status}：${await res.text()}\n${query}`);
  const json = (await res.json()) as { results: { bindings: Record<string, { value: string }>[] } };
  return json.results.bindings.map((b) => Object.fromEntries(Object.entries(b).map(([name, { value }]) => [name, value])));
}

/** 把 IRI 缩成名字：本项目的词汇去掉命名空间（TimeDeposit），其余写成前缀形式（xsd:date）。 */
export function shorten(iri: string): string {
  for (const [prefix, namespace] of Object.entries(NAMESPACES)) {
    if (iri.startsWith(namespace)) return prefix === '' ? iri.slice(namespace.length) : `${prefix}:${iri.slice(namespace.length)}`;
  }
  return iri;
}
