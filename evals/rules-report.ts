// 规则回归的报告：各类测试过了几条，每个活动过没过，没过的原因。
import { allPassed, cell, runLine, summarize, type Case, type Result } from './result.ts';

export type RuleTest = {
  file: string;
  /** 测试写在哪个 describe 里，就是哪一类。 */
  group: string;
  title: string;
  passed: boolean;
  /** 对账的那条测试记下的，圈出了多少人。 */
  customers: number | null;
  error: string | null;
};

export const casesOf = (tests: RuleTest[]): Case[] => tests.map((t) => ({ name: `${t.group}：${t.title}`, checks: { [t.group]: [t.passed ? 1 : 0, 1] } }));

export function rulesReport(tests: RuleTest[], result: Result, seconds: number, campaigns: { campaign: string; label: string }[]): string {
  const failed = tests.filter((t) => !t.passed);
  const lines = [
    '# 规则回归', '',
    `${runLine(result)}用了 ${seconds.toFixed(0)} 秒。`, '',
    failed.length === 0 ? `**${tests.length} 条全部通过。**` : `**${tests.length} 条里有 ${failed.length} 条没有通过**，原因在最后一节。`, '',
    '## 各类', '', '| 类别 | 通过 | 测试文件 |', '|---|---:|---|',
    ...Object.entries(summarize(casesOf(tests))).map(([group, [hit, total]]) =>
      `| ${cell(group)} | ${hit}/${total} | ${[...new Set(tests.filter((t) => t.group === group).map((t) => t.file))].join('、')} |`), '',
    '## 各活动', '',
    '对账：2 万合成客户上，适合的、能联系的，各自规则、独立查询、手写 SQL 圈出的人逐个相同，表里的人数是能联系的。黄金客户：能联系的逐条满足，其余的指得出是哪一条没过，实际值也对。', '',
    '| 活动 | 圈出的人 | 对账 | 黄金客户 |', '|---|---:|---|---|',
    ...campaigns.map(({ campaign, label }) => {
      const own = tests.filter((t) => t.title.startsWith(campaign) && !/\w/.test(t.title[campaign.length] ?? ''));
      const [compared, golden] = [own.filter((t) => t.group === '圈客结果'), own.filter((t) => t.group === '黄金客户')];
      const verdict = (some: RuleTest[]) => (some.length === 0 ? '没有测试' : casesOf(some).every(allPassed) ? '通过' : '**没有通过**');
      return `| ${label}（${campaign}） | ${own.find((t) => t.customers !== null)?.customers ?? ''} | ${verdict(compared)} | ${verdict(golden)} |`;
    }), '',
  ];
  if (failed.length > 0) lines.push('## 没有通过的', '');
  // 准备工作出错会连着一整个文件都没跑到，原因相同，只写一遍
  for (const same of Map.groupBy(failed, (t) => `${t.file}\n${t.error}`).values()) {
    const { file, error } = same[0]!;
    lines.push(`${file}，${same.length} 条：`, '', ...same.slice(0, 5).map((t) => `- ${t.group}：${t.title}`), ...(same.length > 5 ? [`- 还有 ${same.length - 5} 条`] : []), '', '```', error ?? '', '```', '');
  }
  return lines.join('\n');
}
