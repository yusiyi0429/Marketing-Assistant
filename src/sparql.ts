// 向 Fuseki 或 Ontop 发 SELECT。两个端点用的是同一套协议。
import { DATA_NS, NS } from './config.ts';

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

/** 手写的查询不用写前缀声明。生成的 .rq 文件自带声明，不再加一遍。 */
async function post(endpoint: string, query: string, accept: string, signal?: AbortSignal): Promise<Response> {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/sparql-query', accept },
    body: query.startsWith('PREFIX ') ? query : PREFIXES + query,
    signal: signal ?? null,
  });
  if (!res.ok) throw new Error(`SPARQL 查询失败，HTTP ${res.status}：${await res.text()}\n${query}`);
  return res;
}

export async function select(endpoint: string, query: string): Promise<Row[]> {
  const res = await post(endpoint, query, 'application/sparql-results+json');
  const json = (await res.json()) as { results: { bindings: Record<string, { value: string }>[] } };
  return json.results.bindings.map((b) => Object.fromEntries(Object.entries(b).map(([name, { value }]) => [name, value])));
}

/**
 * 只取一列实例 IRI 的查询，边收边给，每批是一组主键。
 * Ontop 中途出错时，状态码仍是 200，异常文字直接接在已经发出的内容后面，所以每一行都要核对格式。
 */
export async function* streamKeys(endpoint: string, query: string, iriPrefix: string, batchSize = 50_000, signal?: AbortSignal): AsyncGenerator<string[]> {
  const res = await post(endpoint, query, 'text/csv', signal);
  let batch: string[] = [];
  let rest = '';
  let headerSeen = false;
  for await (const text of res.body!.pipeThrough(new TextDecoderStream())) {
    const lines = (rest + text).split('\r\n');
    rest = lines.pop()!;
    for (const line of lines) {
      if (!headerSeen) {
        headerSeen = true;
        continue;
      }
      const key = line.slice(iriPrefix.length);
      if (!line.startsWith(iriPrefix) || !/^\d+$/.test(key)) throw new Error(`查询结果里有不认识的内容：${line.slice(0, 300)}\n${query}`);
      batch.push(key);
      if (batch.length === batchSize) {
        yield batch;
        batch = [];
      }
    }
  }
  if (!headerSeen || rest !== '') throw new Error(`查询结果不完整，末尾是：${rest.slice(-300)}\n${query}`);
  if (batch.length > 0) yield batch;
}

/** 一条只取客户的查询圈出的全部客户号。signal 到了就不再等。 */
export async function customersFrom(endpoint: string, query: string, signal?: AbortSignal): Promise<string[]> {
  const customers: string[] = [];
  for await (const batch of streamKeys(endpoint, query, `${DATA_NS}customer/`, undefined, signal)) customers.push(...batch);
  return customers;
}

/** 把 IRI 缩成名字：本项目的词汇去掉命名空间（TimeDeposit），其余写成前缀形式（xsd:date）。 */
export function shorten(iri: string): string {
  for (const [prefix, namespace] of Object.entries(NAMESPACES)) {
    if (iri.startsWith(namespace)) return prefix === '' ? iri.slice(namespace.length) : `${prefix}:${iri.slice(namespace.length)}`;
  }
  return iri;
}
