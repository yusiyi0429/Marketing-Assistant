// 生成 Ontop 对照实验用的 100 条规则变体，参数与 common.py 的 VARIANTS 一致。
// 输出 rules100.toml（100 条 SPARQL 规则）和 v-0.rq … v-99.rq（同样的条件写成查询）。
// 用法：node gen_ontop_rules.mts <输出目录>
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const outDir = process.argv[2];
if (!outDir) {
  console.error('usage: node gen_ontop_rules.mts <out-dir>');
  process.exit(2);
}

type Variant = { min_age: number; cls: string; window: number; min_risk: number; cap: number };

const PFX = 'PREFIX : <https://example.org/bank-marketing#>\nPREFIX xsd: <http://www.w3.org/2001/XMLSchema#>\n';
const D0 = '2026-12-28'; // 基准日
const addDays = (iso: string, n: number) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const LO = addDays(D0, -30);
const CLASSES = ['TimeDeposit', 'WealthProduct', 'Fund', 'LumpSumDeposit', 'InstallmentDeposit'];
const VARIANTS: Variant[] = Array.from({ length: 100 }, (_, i) => ({
  min_age: 30 + (i * 7) % 41, cls: CLASSES[i % 5], window: 15 + (i * 11) % 90, min_risk: 1 + i % 4, cap: 1 + i % 3,
}));

const holdPat = (subj: string, cls: string, hi: string) =>
  '?h :heldBy ' + subj + ' ; a :' + cls + ' ; :maturityDate ?m . FILTER(?m >= "' + D0 + '"^^xsd:date && ?m <= "' + hi + '"^^xsd:date)';
const contPat = (subj: string) =>
  '?t :contactOf ' + subj + ' ; :channel "phone" ; :contactDate ?d . FILTER(?d > "' + LO + '"^^xsd:date)';

// 条件一律写成正向形式：缺数据时没有对应的三元组，客户自然不命中。
const conditions = (v: Variant, indent: string) =>
  indent + '?c a :Customer ; :birthDate ?b ; :riskLevel ?r ; :marketingOptOut ?o .\n' +
  indent + 'FILTER(?b <= "' + (2026 - v.min_age) + '-12-28"^^xsd:date && ?r >= ' + v.min_risk + ' && ?o = false)\n' +
  indent + 'FILTER EXISTS { ' + holdPat('?c', v.cls, addDays(D0, v.window)) + ' }\n' +
  indent + 'OPTIONAL { SELECT ?c (COUNT(?t) AS ?n) WHERE { ' + contPat('?c') + ' } GROUP BY ?c }\n' +
  indent + 'FILTER(COALESCE(?n, 0) < ' + v.cap + ')';

const matchQuery = (v: Variant) => PFX + 'SELECT ?c WHERE {\n' + conditions(v, '  ') + '\n}';

const Q3 = '"""';
const rules = 'rules = [\n' + VARIANTS.map((v, i) =>
  '    ' + Q3 + '\n    PREFIX : <https://example.org/bank-marketing#>\n    PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>\n' +
  '    INSERT { ?c :suitableFor :K' + i + ' . }\n    WHERE {\n' + conditions(v, '      ') + '\n    }\n    ' + Q3).join(',\n') + '\n]\n';

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'rules100.toml'), rules);
VARIANTS.forEach((v, i) => writeFileSync(join(outDir, 'v-' + i + '.rq'), matchQuery(v)));
console.log(JSON.stringify({ rules: VARIANTS.length, out: outDir }));
