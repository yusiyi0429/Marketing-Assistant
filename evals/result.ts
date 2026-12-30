// 三套回归共用的结果格式，和放在哪里。换模型前后的两次结果靠它才能放在一起比，见实施计划第 15 节。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { BUILD_DIR, ROOT } from '../src/config.ts';

export const SUITES = { rules: '规则回归', draft: '起草回归', chat: '对话回归' } as const;
export type Suite = keyof typeof SUITES;

/** 几分之几。只有对错的写成 1/1 或 0/1；一个用例跑几遍的，累加起来。 */
export type Tally = [hit: number, total: number];
export type Case = {
  name: string;
  /** 用不上的检查不写，不写成 0/0。 */
  checks: Record<string, Tally>;
  /** 题目的摘要，名字里看不出题目改过的才写。两次不同就不能比。 */
  input?: string;
};
export const digest = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 12);

export type Result = {
  suite: Suite;
  /** 什么时候开始跑的。 */
  at: string;
  /** 请求里写的模型名，和接口返回的服务端配置标识：名字不变、底层版本换过，看后者。规则回归不调用模型。 */
  model: string | null;
  fingerprints: string[];
  releaseId: number;
  asOf: string;
  cases: Case[];
  /** 费用、耗时这类越小越好的数，名字里带单位。不知道的是 null。 */
  costs: Record<string, number | null>;
};

export const add = ([a, b]: Tally, [c, d]: Tally): Tally => [a + c, b + d];
export const allPassed = (c: Case): boolean => Object.values(c.checks).every(([hit, total]) => hit === total);
export const percent = ([hit, total]: Tally): string => (total === 0 ? '' : `${((100 * hit) / total).toFixed(0)}%`);

/** 各项检查的合计，按第一次出现的先后。 */
export function summarize(cases: Case[]): Record<string, Tally> {
  const totals: Record<string, Tally> = {};
  for (const { checks } of cases) {
    for (const [name, tally] of Object.entries(checks)) totals[name] = add(totals[name] ?? [0, 0], tally);
  }
  return totals;
}

/** 同一个用例跑了几遍的，各项检查累加成一个。 */
export const mergeRuns = (cases: Case[]): Case[] => [...Map.groupBy(cases, (c) => c.name)].map(([name, runs]) => ({ ...runs[0]!, name, checks: summarize(runs) }));

export type Spread = { count: number; median: number; p95: number; max: number };
/** 一组数的中位、95 分位和最大。一个都没有时全是 0。 */
export function spread(values: number[]): Spread {
  const sorted = values.toSorted((a, b) => a - b);
  const at = (p: number) => sorted[Math.ceil(p * sorted.length) - 1] ?? 0;
  return { count: sorted.length, median: at(0.5), p95: at(0.95), max: at(1) };
}

/** 抽取不在三套回归里：没有逐题的对错，不能拿来前后比，只是结果放在一起。 */
type Folder = Suite | 'extract';
const suiteDirectory = (suite: Folder) => join(BUILD_DIR, 'evals', suite);

/** 每跑一次建一个目录，用开始的时间命名，不盖掉以前的。label 是模型名，或者说明只跑了几份。 */
export function runDirectory(suite: Folder, at: Date, label = ''): string {
  const time = at.toLocaleString('sv-SE').replace(/[-:]/g, '').replace(' ', '-');
  const directory = join(suiteDirectory(suite), [time, label].filter(Boolean).join('-'));
  mkdirSync(directory, { recursive: true });
  return directory;
}

/** 对话回归每条回复的原文，放在结果旁边。 */
export const REPLIES = 'replies.json';

/** 写下结果和报告，返回报告在仓库里的路径。 */
export function save(directory: string, result: Result, report: string): string {
  writeFileSync(join(directory, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
  writeFileSync(join(directory, 'report.md'), report);
  return relative(ROOT, join(directory, 'report.md'));
}

/** 在终端里列出各项检查的合计。给了 before，不同的一并列出来。 */
export function printChecks(result: Result, before?: Record<string, Tally>): void {
  const show = (tally: Tally | undefined) => (tally ? `${tally.join('/')} ${percent(tally)}` : '没有');
  console.table(Object.fromEntries(Object.entries(summarize(result.cases)).map(([check, tally]) =>
    [check, { 通过: show(tally), ...(before && { 原来: show(before[check]) }) }])));
}

/** 报告开头的一句：什么时候、哪个模型、哪个发布。 */
export const runLine = ({ at, model, fingerprints, releaseId, asOf }: Omit<Result, 'suite' | 'cases' | 'costs'>): string =>
  `${new Date(at).toLocaleString('zh-CN')}${model === null ? '' : `，${model}（服务端配置 ${fingerprints.join('、') || '没有返回'}）`}，发布 ${releaseId}，基准日 ${asOf}。`;
/** 放进 Markdown 表格的一格。 */
export const cell = (text: string): string => text.replaceAll('|', '\\|').replaceAll('\n', ' ');

export const load = (directory: string): Result => JSON.parse(readFileSync(join(directory, 'result.json'), 'utf8')) as Result;

/** 这一套跑完的各次，旧的在前。中途出错的没有结果，不算。 */
export function pastRuns(suite: Suite): string[] {
  if (!existsSync(suiteDirectory(suite))) return [];
  const names = readdirSync(suiteDirectory(suite), { withFileTypes: true }).filter((e) => e.isDirectory() && /^\d{8}-\d{6}/.test(e.name)).map((e) => e.name);
  return names.sort().map((name) => join(suiteDirectory(suite), name)).filter((directory) => existsSync(join(directory, 'result.json')));
}
