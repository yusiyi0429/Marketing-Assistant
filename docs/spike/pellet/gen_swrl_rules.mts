// 生成 M5 对照实验用的 SWRL 规则（RDF 写法，Turtle）。参数与 common.py 的 VARIANTS 一致。
// 输出：
//   rules-r12.ttl        第 6.1 节那条口径，年龄、到期天数、触达次数用 ETL 预先算好的整数属性
//   rules-r12-dates.ttl  同一条口径，年龄和到期窗口改成与日期常量比较
//   rules-r12-nocap.ttl  同一条口径去掉频控（不做 ETL 预聚合时 SWRL 能写出的部分）
//   rules-100.ttl        100 条同形规则
// 用法：node gen_swrl_rules.mts <输出目录>
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const outDir = process.argv[2];
if (!outDir) {
  console.error('usage: node gen_swrl_rules.mts <out-dir>');
  process.exit(2);
}

type Variant = { min_age: number; cls: string; window: number; min_risk: number; cap: number };
const D0 = '2026-12-28'; // 基准日
const addDays = (iso: string, n: number) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const CLASSES = ['TimeDeposit', 'WealthProduct', 'Fund', 'LumpSumDeposit', 'InstallmentDeposit'];
const VARIANTS: Variant[] = Array.from({ length: 100 }, (_, i) => ({
  min_age: 30 + (i * 7) % 41, cls: CLASSES[i % 5], window: 15 + (i * 11) % 90, min_risk: 1 + i % 4, cap: 1 + i % 3,
}));
const R12: Variant = { min_age: 55, cls: 'TimeDeposit', window: 30, min_risk: 2, cap: 2 };

const HEAD = [
  '@prefix :      <https://example.org/bank-marketing#> .',
  '@prefix swrl:  <http://www.w3.org/2003/11/swrl#> .',
  '@prefix swrlb: <http://www.w3.org/2003/11/swrlb#> .',
  '@prefix xsd:   <http://www.w3.org/2001/XMLSchema#> .',
  '@prefix v:     <urn:swrl#> .',
  '',
  ...['c', 'h', 'a', 'n', 'r', 'k', 'b', 'm'].map((x) => 'v:' + x + ' a swrl:Variable .'),
  '',
].join('\n');

const cls = (c: string, x: string) => '[ a swrl:ClassAtom ; swrl:classPredicate :' + c + ' ; swrl:argument1 v:' + x + ' ]';
const dp = (p: string, x: string, y: string) => '[ a swrl:DatavaluedPropertyAtom ; swrl:propertyPredicate :' + p + ' ; swrl:argument1 v:' + x + ' ; swrl:argument2 ' + y + ' ]';
const op = (p: string, x: string, y: string) => '[ a swrl:IndividualPropertyAtom ; swrl:propertyPredicate :' + p + ' ; swrl:argument1 v:' + x + ' ; swrl:argument2 ' + y + ' ]';
const bi = (b: string, ...args: string[]) => '[ a swrl:BuiltinAtom ; swrl:builtin swrlb:' + b + ' ; swrl:arguments ( ' + args.join(' ') + ' ) ]';
const date = (iso: string) => '"' + iso + '"^^xsd:date';

type Form = 'ints' | 'dates' | 'nocap';
const rule = (v: Variant, campaign: string, form: Form) => {
  const body = [cls('Customer', 'c')];
  if (form === 'dates') {
    body.push(dp('birthDate', 'c', 'v:b'), bi('lessThanOrEqual', 'v:b', date((2026 - v.min_age) + '-12-28')));
  } else {
    body.push(dp('hasAge', 'c', 'v:a'), bi('greaterThanOrEqual', 'v:a', String(v.min_age)));
  }
  body.push(op('holds', 'c', 'v:h'), cls(v.cls, 'h'));
  if (form === 'dates') {
    body.push(dp('maturityDate', 'h', 'v:m'), bi('greaterThanOrEqual', 'v:m', date(D0)), bi('lessThanOrEqual', 'v:m', date(addDays(D0, v.window))));
  } else {
    body.push(dp('daysToMaturity', 'h', 'v:n'), bi('greaterThanOrEqual', 'v:n', '0'), bi('lessThanOrEqual', 'v:n', String(v.window)));
  }
  body.push(dp('riskLevel', 'c', 'v:r'), bi('greaterThanOrEqual', 'v:r', String(v.min_risk)), dp('marketingOptOut', 'c', 'false'));
  if (form !== 'nocap') body.push(dp('phoneContacts30d', 'c', 'v:k'), bi('lessThan', 'v:k', String(v.cap)));
  return ':' + campaign + ' a :Campaign .\n[] a swrl:Imp ;\n  swrl:body (\n    ' + body.join('\n    ') + '\n  ) ;\n  swrl:head ( ' + op('suitableFor', 'c', ':' + campaign) + ' ) .\n';
};

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'rules-r12.ttl'), HEAD + rule(R12, 'PensionWeek', 'ints'));
writeFileSync(join(outDir, 'rules-r12-dates.ttl'), HEAD + rule(R12, 'PensionWeek', 'dates'));
writeFileSync(join(outDir, 'rules-r12-nocap.ttl'), HEAD + rule(R12, 'PensionWeek', 'nocap'));
writeFileSync(join(outDir, 'rules-100.ttl'), HEAD + VARIANTS.map((v, i) => rule(v, 'K' + i, 'ints')).join('\n'));
console.log(JSON.stringify({ out: outDir, files: 4 }));
