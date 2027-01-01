// 抽取一遍：从表结构和现有的口径抽候选，和手写的本体比，再看数据里有多少、口径能不能用。约定见实施计划第 16 节的 M7。
// 在正在运行的发布上做，只读，不调用模型。
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Pool } from 'pg';
import { onRelease } from '../engine/evaluate.ts';
import { devStack } from '../engine/processes.ts';
import { releasedFiles } from '../engine/release.ts';
import { inParallel } from '../parallel.ts';
import { definitionsOf } from '../platform/definitions.ts';
import { fill, type Tally } from '../rules/functions.ts';
import { parseRules } from '../rules/load.ts';
import { FUNCTIONS, readback, timeWindow } from '../rules/readback.ts';
import { renderer } from '../rules/render.ts';
import type { Condition } from '../rules/schema.ts';
import { conjuncts, type Exists, type Node } from '../rules/tree.ts';
import type { Semantics } from '../semantic/semantics.ts';
import { select } from '../sparql.ts';
import { datasetAsOf } from '../synth/generate.ts';
import type { Judged, JudgedRule, RuleCandidate, Skipped, TableCandidate } from './candidate.ts';
import { beyondReach, compareRules, compareTables, coverageOf, describeTable, type Score, type ValueScore } from './compare.ts';
import { reportOf } from './report.ts';
import { extractRules } from './rules.ts';
import { extractTables } from './tables.ts';
import { compileCondition, usabilityOf } from './usable.ts';

export type Extraction = {
  release: number;
  /** 发布的基准日，数客户用它。 */
  asOf: string;
  /** 数据的基准日，判断日期列在过去还是将来用它。 */
  datasetAsOf: string;
  tables: { candidates: Judged<TableCandidate>[]; skipped: Skipped[]; scores: Score[]; values: ValueScore };
  rules: { candidates: JudgedRule[]; scores: Score[] };
  coverage: ReturnType<typeof coverageOf>;
  beyond: ReturnType<typeof beyondReach>;
};

/** 同时向 Ontop 发几条查询。每条都占一个数据库连接。 */
const AT_ONCE = 2;

/** 一条口径候选要数的人：客群是满足条件的，函数是每组见过的参数各数一次，至少有一条记录算进去的。 */
function countable(c: RuleCandidate): { params: Record<string, number>; condition: Condition }[] {
  if (c.kind === 'segment') return [{ params: {}, condition: c.when }];
  return c.seen.map((params) => { const { link, where }: Tally = fill(c.compute, params).tally; return { params, condition: { exists: { link, where } } }; });
}

function describeRule(c: RuleCandidate, node: Node, { vocabulary: { properties, enumValues } }: Semantics): string {
  if (c.kind === 'segment') return readback(node, enumValues);
  const { record, where } = node as Exists;
  const { fn, tally: { path } } = fill(c.compute, c.seen[0]!);
  const conditions = conjuncts(where).map((n) => (n.kind === 'compare' ? timeWindow(n) : null) ?? readback(n, enumValues));
  const params = Object.keys(c.seen[0]!).map((param) => `${param} 见过 ${[...new Set(c.seen.map((s) => s[param]))].join('、')}`);
  const result = fn === 'count' ? `有几${record.unit ?? '条'}` : `${properties.get(path!)!.label}${FUNCTIONS[fn]}`;
  return `${record.label}里${conditions.join('、')}的，${result}${params.length > 0 ? `。可以换的数：${params.join('，')}` : ''}`;
}

export function extract(pool: Pool, stack = devStack): Promise<Extraction> {
  return onRelease(pool, stack)(async ({ client, run, semantics }) => {
    // 锁发布的那一句要能写，过了那一句就不许再写
    await client.query('SET LOCAL transaction_read_only = on');
    const files = await releasedFiles(client);
    const rules = parseRules(files);
    const dataDay = await datasetAsOf(client);
    const { view } = definitionsOf(files, semantics, run.campaigns);

    const { candidates: fromTables, skipped } = await extractTables(client, dataDay);
    const tables = compareTables(fromTables, skipped, semantics);
    const users = new Map([...view.classes, ...view.properties, ...view.relations].map(({ name, usage }) => [name, [...usage.functions, ...usage.segments, ...usage.policies, ...usage.campaigns]]));
    const usable = usabilityOf(fromTables, tables.inOntology, semantics, (name) => users.get(name) ?? []);

    const fromRules = extractRules(rules);
    const compared = compareRules(fromRules, rules, semantics.vocabulary);
    const callers = new Map(view.functions.map(({ name, calls }) => [name, [...new Set(calls.map((c) => c.name))]]));
    const counts = fromRules.flatMap((c) => countable(c).map(({ params, condition }) => ({ id: c.id, params, node: compileCondition(condition, semantics, rules.segments) })));
    const customers = await inParallel(counts, async ({ node }) => {
      const [row] = await select(run.endpoint, `SELECT (COUNT(DISTINCT ?c) AS ?n) WHERE { ?c a :Customer . ${renderer(run.asOf).clause(node, '?c')} }`);
      return Number(row!.n);
    }, AT_ONCE);

    return {
      release: run.releaseId, asOf: run.asOf, datasetAsOf: dataDay,
      tables: {
        candidates: fromTables.map((c) => ({ ...c, definition: describeTable(c, fromTables, tables.inOntology), ontology: tables.inOntology.get(c.id)!, rules: usable.get(c.id)! })),
        skipped, scores: tables.scores, values: tables.values,
      },
      rules: {
        candidates: fromRules.map((c): JudgedRule => {
          const ontology = compared.inOntology.get(c.id)!;
          const by = (ontology && (c.kind === 'segment' ? users : callers).get(ontology.name)) ?? [];
          return {
            ...c, definition: describeRule(c, counts.find((k) => k.id === c.id)!.node, semantics), ontology,
            rules: ontology === null ? { status: 'after_adoption', needs: [] } : by.length > 0 ? { status: 'used', by } : { status: 'usable' },
            reach: counts.flatMap((k, i) => (k.id === c.id ? [{ params: k.params, customers: customers[i]! }] : [])),
          };
        }),
        scores: compared.scores,
      },
      coverage: coverageOf(semantics.vocabulary, tables, compared),
      beyond: beyondReach(semantics),
    };
  });
}

/** 写成两份：给程序看的 candidates.json，给人看的 report.md。里面没有写时间，同样的输入写出来逐字节相同。 */
export function writeExtraction(extraction: Extraction, directory: string): { candidates: string; report: string } {
  const paths = { candidates: join(directory, 'candidates.json'), report: join(directory, 'report.md') };
  mkdirSync(directory, { recursive: true });
  writeFileSync(paths.candidates, `${JSON.stringify(extraction, null, 2)}\n`);
  writeFileSync(paths.report, reportOf(extraction));
  return paths;
}
