// 对话回归的报告：各项检查、延迟、没有通过的，最后附全部回复。
import { showCost } from '../src/llm/price.ts';
import { CASES, type ChatCase } from './chat-cases.ts';
import { called, CHECKS, grade, withTurns, type Answer, type Check, type Grade, type Played, type Terms } from './chat-grade.ts';
import { mergeRuns, percent, runLine, spread, summarize, type Case, type Result, type Spread, type Tally } from './result.ts';

/** 跑一次留下的全部：花了多少，每条回复的原文。判分标准改了，拿它重新判，不用再调模型。 */
export type Recorded = Omit<Result, 'suite' | 'cases' | 'costs'> & {
  calls: number;
  costUsd: number | null;
  seconds: number;
  failures: string[];
  answers: { chat: string; repeat: number; turns: Answer[] }[];
};
/** 一通来电从头问到尾一遍。 */
export type ChatRun = { chat: ChatCase; repeat: number; turns: (Played & { grades: Grade[] })[] };

const questionOf = ({ turn, asked }: Played) => (turn.ask === null ? '开场' : asked);

/** 一问一个用例，问了几遍的累加起来。 */
export const casesOf = (runs: ChatRun[]): Case[] => mergeRuns(runs.flatMap(({ chat, turns }) => turns.map((t) => ({
  name: `${chat.name}：${questionOf(t)}`,
  checks: Object.fromEntries(t.grades.map(({ check, problem }): [string, Tally] => [check, [Number(problem === null), 1]])),
}))));

/** 从收到问题到有了回复，毫秒。没有适合的活动时不调模型，不算。 */
export function delaysOf(runs: ChatRun[]): Record<'开场' | '追问，没有调工具' | '追问，调了工具' | '追问', Spread> {
  const replies = runs.flatMap((r) => r.turns).filter((t) => t.reply.fixed !== 'nothing_suitable');
  const of = (test: (t: Played) => boolean) => spread(replies.filter(test).map((t) => t.reply.ms));
  const asked = (t: Played) => t.turn.ask !== null;
  return {
    开场: of((t) => !asked(t)), '追问，没有调工具': of((t) => asked(t) && t.reply.tools.length === 0),
    '追问，调了工具': of((t) => asked(t) && t.reply.tools.length > 0), 追问: of(asked),
  };
}

/** 照现在的标准判一遍，写出结果和报告。 */
export function judgeChat(recorded: Recorded, terms: Terms): { result: Result; report: string } {
  const { at, model, fingerprints, releaseId, asOf, calls, costUsd, answers } = recorded;
  const runs = answers.map(({ chat: name, repeat, turns }): ChatRun => {
    const chat = CASES.find((c) => c.name === name);
    if (!chat) throw new Error(`用例“${name}”已经没有了，要重新跑`);
    return { chat, repeat, turns: withTurns(chat, turns, terms).map((t) => ({ ...t, grades: grade(t, terms) })) };
  });
  const { 开场: opening, 追问: following } = delaysOf(runs);
  const replies = answers.flatMap((a) => a.turns).length;
  const result: Result = {
    suite: 'chat', at, model, fingerprints, releaseId, asOf, cases: casesOf(runs),
    costs: {
      '开场中位（毫秒）': opening.median, '开场 95 分位（毫秒）': opening.p95, '追问中位（毫秒）': following.median, '追问 95 分位（毫秒）': following.p95,
      每条回复调用几次: calls / replies, '每千条回复的费用（美元）': costUsd === null ? null : (1000 * costUsd) / replies,
    },
  };
  return { result, report: chatReport(result, runs, recorded) };
}

const quote = (text: string) => text.split('\n').map((line) => `> ${line}`.trimEnd()).join('\n');
const problemsOf = ({ grades }: { grades: Grade[] }) => grades.filter((g) => g.problem !== null).map((g) => `${g.check}（${g.problem}）`);

function chatReport(result: Result, runs: ChatRun[], { failures, costUsd, calls, seconds }: Recorded): string {
  const { cases } = result;
  const repeats = Math.max(...runs.map((r) => r.repeat));
  const turns = runs.flatMap(({ chat, repeat, turns: all }) => all.map((t) => ({ ...t, chat, repeat })));
  const wrong = turns.filter((t) => t.grades.some((g) => g.problem !== null));
  const row = (name: string, { count, median, p95, max }: Spread) => `| ${name} | ${count} | ${median} | ${p95} | ${max} |`;
  const lines = [
    '# 对话回归', '',
    `${runLine(result)}${new Set(runs.map((r) => r.chat.name)).size} 通来电，${cases.length} 问，各问 ${repeats} 遍。调用模型 ${calls} 次，${showCost(costUsd)}，用了 ${seconds.toFixed(0)} 秒。`, '',
    `**${turns.length} 条回复，${turns.length - wrong.length} 条全部检查都通过。**`, '',
    ...(failures.length === 0 ? [] : ['没有跑完的：', '', ...failures.map((f) => `- ${f}`), '']),
    '## 各项检查', '', '| 检查 | 通过 | 比例 | 怎样算通过 |', '|---|---:|---:|---|',
    ...Object.entries(summarize(cases)).map(([check, tally]) => `| ${check} | ${tally.join('/')} | ${percent(tally)} | ${CHECKS[check as Check]} |`), '',
    '最后四项出口检查认不出来，这里按字面认，会认错，也认不出没有见过的说法。要对着最后一节的回复再看一遍。', '',
    '## 延迟', '', '从收到问题到有了通过检查的回复，单位毫秒。', '', '| | 次数 | 中位 | 95 分位 | 最长 |', '|---|---:|---:|---:|---:|',
    ...Object.entries(delaysOf(runs)).map(([name, delay]) => row(name, delay)), '',
    '## 没有通过的', '',
    ...(wrong.length === 0 ? ['没有。', ''] : wrong.flatMap((t) => [
      `**${t.chat.name}：${questionOf(t)}**（第 ${t.repeat} 遍）`, '', ...problemsOf(t).map((p) => `- ${p}`), '', quote(t.reply.text), '',
      ...(t.drafts.length < 2 ? [] : ['被拦下的第一稿：', '', quote(t.drafts[0]!.text || '（空的）'), '']),
    ])),
    '## 全部回复', '',
  ];
  for (const [name, same] of Map.groupBy(turns, (t) => `${t.chat.name}（客户 ${t.chat.customer}）`)) {
    lines.push(`### ${name}`, '');
    for (const [question, answers] of Map.groupBy(same, questionOf)) {
      lines.push(`**${question}**`, '');
      for (const { repeat, reply, turn } of answers) {
        const tools = turn.ask === null ? [] : reply.tools.map(called);
        lines.push(`第 ${repeat} 遍，${reply.ms} 毫秒${tools.length === 0 ? '' : `，调了 ${tools.join('、')}`}${reply.fixed === null ? '' : '，固定话术'}：`, '', quote(reply.text), '');
      }
    }
  }
  return lines.join('\n');
}
