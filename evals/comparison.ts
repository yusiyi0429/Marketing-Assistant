// 两次回归放在一起，看哪里变差。换模型、改提示词、换发布前后都用它，见实施计划第 15 节。
import { add, cell, percent, SUITES, type Result, type Tally } from './result.ts';

/** 某个用例的某项检查，前后不一样。 */
export type Change = { name: string; check: string; before: Tally; after: Tally };
export type Comparison = {
  /** 各项检查的合计，只算两边都有的用例。 */
  checks: { check: string; before: Tally; after: Tally }[];
  /** 差得多的在前。 */
  worse: Change[];
  better: Change[];
  /** 比了几个用例，题目改过没有比的，和只有一边有的。 */
  common: number;
  altered: string[];
  onlyBefore: string[];
  onlyAfter: string[];
};

const rate = ([hit, total]: Tally) => hit / total;

export function compare(before: Result, after: Result): Comparison {
  const later = new Map(after.cases.map((c) => [c.name, c]));
  const totals = new Map<string, { before: Tally; after: Tally }>();
  const changes: Change[] = [];
  const altered: string[] = [];
  let common = 0;
  for (const { name, checks, input } of before.cases) {
    const now = later.get(name);
    if (!now) continue;
    if (input !== now.input) {
      altered.push(name);
      continue;
    }
    common++;
    for (const [check, was] of Object.entries(checks)) {
      const is = now.checks[check];
      // 一边没有判这一项，或者没有东西可判（一句引文都没有），比不了
      if (!is || was[1] === 0 || is[1] === 0) continue;
      const sum = totals.get(check) ?? { before: [0, 0], after: [0, 0] };
      totals.set(check, { before: add(sum.before, was), after: add(sum.after, is) });
      if (rate(is) !== rate(was)) changes.push({ name, check, before: was, after: is });
    }
  }
  const drop = (c: Change) => rate(c.before) - rate(c.after);
  const names = new Set(before.cases.map((c) => c.name));
  return {
    checks: [...totals].map(([check, sum]) => ({ check, ...sum })),
    worse: changes.filter((c) => drop(c) > 0).sort((a, b) => drop(b) - drop(a)),
    better: changes.filter((c) => drop(c) < 0).sort((a, b) => drop(a) - drop(b)),
    common, altered, onlyBefore: before.cases.filter((c) => !later.has(c.name)).map((c) => c.name), onlyAfter: after.cases.filter((c) => !names.has(c.name)).map((c) => c.name),
  };
}

const number = (n: number | null | undefined) => (n === null || n === undefined ? '不知道' : String(Number(n.toPrecision(4))));

/** 前后各是一次的结果，和它的目录名。 */
export function comparisonReport([before, beforeRun]: [Result, string], [after, afterRun]: [Result, string]): string {
  const { checks, worse, better, common, altered, onlyBefore, onlyAfter } = compare(before, after);
  const row = (name: string, of: (r: Result) => string) => `| ${name} | ${of(before)} | ${of(after)} |`;
  const points = (b: Tally, a: Tally) => 100 * (rate(a) - rate(b));
  const change = (b: Tally, a: Tally) => {
    const p = points(b, a);
    return p === 0 ? '' : p < 0 ? `**变差 ${(-p).toFixed(0)} 个百分点**` : `变好 ${p.toFixed(0)} 个百分点`;
  };
  const changed = (title: string, changes: Change[]) => [
    `## ${title}`, '',
    ...(changes.length === 0 ? ['没有。'] : ['| 用例 | 检查 | 前 | 后 |', '|---|---|---:|---:|', ...changes.map((c) => `| ${cell(c.name)} | ${cell(c.check)} | ${c.before.join('/')} | ${c.after.join('/')} |`)]), '',
  ];
  const costNames = [...new Set([...Object.keys(before.costs), ...Object.keys(after.costs)])];
  return [
    `# ${SUITES[before.suite]}：两次对比`, '',
    '| | 前 | 后 |', '|---|---|---|',
    row('时间', (r) => new Date(r.at).toLocaleString('zh-CN')), row('模型', (r) => r.model ?? '不调用模型'), row('服务端配置', (r) => r.fingerprints.join('、')),
    row('发布和基准日', (r) => `${r.releaseId}，${r.asOf}`), `| 结果 | ${beforeRun} | ${afterRun} |`, '',
    ...(before.releaseId === after.releaseId && before.asOf === after.asOf ? [] : ['两次用的发布或基准日不同，变化不一定是模型带来的。', '']),
    `**比了 ${common} 个用例，${new Set(worse.map((c) => c.name)).size} 个有检查变差，${new Set(better.map((c) => c.name)).size} 个有检查变好。**同一个模型跑两次也会有出入，差一两遍的，重跑一次再下结论。`, '',
    '## 各项检查', '', '| 检查 | 前 | 后 | 变化 |', '|---|---:|---:|---|',
    ...checks.map(({ check, before: b, after: a }) => `| ${cell(check)} | ${b.join('/')}（${percent(b)}） | ${a.join('/')}（${percent(a)}） | ${change(b, a)} |`), '',
    ...changed('变差的', worse), ...changed('变好的', better),
    ...(costNames.length === 0 ? [] : ['## 耗时和费用', '', '| | 前 | 后 |', '|---|---:|---:|', ...costNames.map((name) => row(name, (r) => number(r.costs[name]))), '']),
    ...(altered.length + onlyBefore.length + onlyAfter.length === 0 ? [] : [
      '## 没有比的用例', '', '只有一边有，或者两次之间题目改过，没有算进上面的数。', '', ...altered.map((name) => `- 改过：${name}`), ...onlyBefore.map((name) => `- 前：${name}`), ...onlyAfter.map((name) => `- 后：${name}`), '',
    ]),
  ].join('\n');
}
