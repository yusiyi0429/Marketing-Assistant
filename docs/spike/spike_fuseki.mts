// Jena 语义层小实验：从 Fuseki 取类闭包、绑定和活动知识，并与此前 SQL 实验用的闭包表对比。
// 用法：node spike_fuseki.mts <SPARQL 端点> <common.py 路径>
import { readFileSync } from 'node:fs';

const [endpoint, commonPath] = process.argv.slice(2);
if (!endpoint || !commonPath) {
  console.error('usage: node spike_fuseki.mts <sparql-endpoint> <path-to-common.py>');
  process.exit(2);
}

const PREFIXES = [
  'PREFIX : <https://example.org/bank-marketing#>',
  'PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>',
  'PREFIX skos: <http://www.w3.org/2004/02/skos/core#>',
  'PREFIX rr: <http://www.w3.org/ns/r2rml#>',
].join('\n');

type Row = Record<string, string>;
type SparqlJson = { results: { bindings: Record<string, { value: string }>[] } };

async function select(query: string): Promise<Row[]> {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/sparql-query', accept: 'application/sparql-results+json' },
    body: PREFIXES + '\n' + query,
  });
  if (!res.ok) throw new Error('SPARQL ' + res.status + ': ' + (await res.text()));
  const json = (await res.json()) as SparqlJson;
  return json.results.bindings.map((b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.value])));
}

const local = (iri: string) => iri.replace(/^.*[#/]/, '');
const pairKey = (a: string, b: string) => a + '>' + b;

// 1. 类闭包：产品类之间的（子类，父类），自反且传递。
const closureQuery = [
  'SELECT ?sub ?sup WHERE {',
  '  ?sub rdfs:subClassOf+ :Product .',
  '  ?sup rdfs:subClassOf+ :Product .',
  '  ?sub rdfs:subClassOf* ?sup .',
  '}',
].join('\n');
const closure = (await select(closureQuery)).map((r) => pairKey(local(r.sub), local(r.sup))).sort();

const py = readFileSync(commonPath, 'utf8');
const seg = py.slice(py.indexOf('CLOSURE = ['));
const oracle = [...seg.matchAll(/[(]"([A-Za-z]+)","([A-Za-z]+)"[)]/g)].map((m) => pairKey(m[1], m[2])).sort();

// 2. 绑定：类对应哪张表，属性对应哪一列（R2RML）。
const bindingQuery = [
  'SELECT ?cls ?table ?prop ?column WHERE {',
  '  ?m a rr:TriplesMap ;',
  '     rr:logicalTable/rr:tableName ?table ;',
  '     rr:subjectMap/rr:class ?cls ;',
  '     rr:predicateObjectMap [ rr:predicate ?prop ; rr:objectMap/rr:column ?column ] .',
  '} ORDER BY ?table ?column',
].join('\n');
const bindings = (await select(bindingQuery)).map((r) => local(r.cls) + '.' + local(r.prop) + ' -> ' + r.table + '.' + r.column);

// 3. 活动知识：活动事实，加上沿活动类层次继承下来的策略。
const campaignQuery = [
  'SELECT ?label ?minRisk ?disclosure ?policy ?policyFile WHERE {',
  '  :PensionWeek rdfs:label ?label ; :minRiskLevel ?minRisk ; :mandatoryDisclosure ?disclosure ;',
  '               a/rdfs:subClassOf* ?cls .',
  '  ?policy :appliesTo ?cls ; :definedIn ?policyFile .',
  '}',
].join('\n');
const campaign = (await select(campaignQuery)).map((r) => ({ ...r, policy: local(r.policy) }));

// 4. 按标签或同义词找词汇：起草时把文档里的说法对到本体词汇。
const termQuery = 'SELECT ?term WHERE { ?term rdfs:label|skos:altLabel "定存"@zh }';
const term = (await select(termQuery)).map((r) => local(r.term));

// 5. 延迟：闭包查询连续跑 200 次。
const times: number[] = [];
for (let i = 0; i < 200; i++) {
  const t0 = performance.now();
  await select(closureQuery);
  times.push(performance.now() - t0);
}
times.sort((a, b) => a - b);
const pct = (p: number) => Number(times[Math.min(times.length - 1, Math.floor(times.length * p))].toFixed(2));

console.log(JSON.stringify({
  closure_pairs: closure.length,
  closure_equals_sql_spike: JSON.stringify(closure) === JSON.stringify(oracle),
  only_in_jena: closure.filter((x) => !oracle.includes(x)),
  only_in_sql_spike: oracle.filter((x) => !closure.includes(x)),
  bindings,
  campaign,
  term_for_synonym: term,
  latency_ms: { p50: pct(0.5), p95: pct(0.95), max: Number(times[times.length - 1].toFixed(2)) },
}, null, 1));
