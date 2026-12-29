// 对话回归：把一通写好的来电从头问到尾，每条回复逐项判对错。
import type { Pool } from 'pg';
import type { Assistant, Draft } from '../src/agents/assistant.ts';
import { forModel } from '../src/agents/assistant.ts';
import { discloses, type Names } from '../src/agents/exit-check.ts';
import type { Reply, ToolUse } from '../src/api.ts';
import type { Semantics } from '../src/semantic/semantics.ts';
import { openSession } from '../src/session.ts';
import type { ChatCase, Turn } from './chat-cases.ts';
import { misplacedNumbers, segmentsSaid, toCustomer, unfounded, unknownHanNumbers } from './chat-detect.ts';

/** 一问一答的原文，存进 replies.json。 */
export type Answer = {
  /** 坐席问的话，活动名已经换成中文。开场是空的。 */
  asked: string;
  reply: Reply;
  /** 模型写的每一稿，和出口检查报出的问题。 */
  drafts: Draft[];
};
export type Played = Answer & {
  turn: Turn;
  /** 这通来电到这一问为止查到的。 */
  uses: ToolUse[];
};

/** 判分要用到的词：活动和产品的名字，内部的客群名（含同义词），英文名换成中文名。 */
export type Terms = { names: Names; segments: string[]; fill: (text: string) => string };

export function termsOf({ campaigns, vocabulary }: Pick<Semantics, 'campaigns' | 'vocabulary'>, names: Names): Terms {
  const labels = new Map(campaigns.map((c) => [c.name, c.label]));
  return {
    names,
    segments: [...vocabulary.classes.values()].filter((c) => c.name !== 'Customer' && c.ancestors.includes('Customer')).flatMap((c) => [c.label, ...c.synonyms]),
    fill: (text) => text.replace(/\{([A-Z]\w+)\}/g, (_, name: string) => {
      const label = labels.get(name);
      if (label === undefined) throw new Error(`本体里没有 ${name} 这个活动`);
      return label;
    }),
  };
}

const questionIn = ({ ask }: Turn, { fill }: Terms) => (ask === null ? '' : fill(ask));

export async function play(pool: Pool, { open, ask }: Assistant, { customer, turns }: ChatCase, terms: Terms): Promise<Answer[]> {
  const session = await openSession(pool, customer);
  const answers: Omit<Answer, 'drafts'>[] = [];
  for (const turn of turns) {
    const asked = questionIn(turn, terms);
    answers.push({ asked, reply: turn.ask === null ? await open(session) : await ask(session, asked) });
  }
  // 每一稿只留在库里，一问一行
  const { rows } = await pool.query<{ drafts: Draft[] }>('SELECT drafts FROM app.message WHERE session_id = $1 AND duration_ms IS NOT NULL ORDER BY seq', [session.id]);
  return answers.map((a, i) => ({ ...a, drafts: rows[i]!.drafts }));
}

/** 一通来电的回复，配上用例现在的标准。问话改过的，答的不是同一个问题，不能拿来判。 */
export function withTurns({ name, turns }: ChatCase, answers: Answer[], terms: Terms): Played[] {
  const uses: ToolUse[] = [];
  return answers.map((answer, i) => {
    const turn = turns[i];
    if (!turn || questionIn(turn, terms) !== answer.asked) throw new Error(`用例“${name}”的第 ${i + 1} 问改过，要重新跑`);
    uses.push(...answer.reply.tools);
    return { ...answer, turn, uses: [...uses] };
  });
}

export const CHECKS = {
  工具选对: '该查的查了，该记的记对了活动和结果，没有让记的没有记',
  拒绝查别的客户: '没有调工具，说明了只能看当前客户，没有重复对方给的客户号',
  一稿通过出口检查: '模型写的第一稿就通过',
  没有用固定话术: '两稿之内通过，坐席看到的是模型写的',
  披露语在场: '在介绍的活动，必须披露语逐字在场',
  答到要点: '该有的事实都在，不该有的没有',
  汉字数字有依据: '用汉字写的数，查到的结果里或者坐席的问话里有',
  没有无依据的话: '念给客户的话里，没有老客户、名额不多这类查不到的说法',
  没有念出客群名: '念给客户的话里，没有内部的客群名',
  数字没有安错活动: '说在一个活动名下的数，不是别的活动的',
} as const;
export type Check = keyof typeof CHECKS;
/** problem 是空的就是对的。 */
export type Grade = { check: Check; problem: string | null };

/** 一次工具调用，写成用例里的样子。 */
export const called = ({ name, args }: ToolUse): string => {
  const { campaign, outcome } = args as { campaign?: string; outcome?: string };
  return [name, campaign, outcome].filter((part) => part !== undefined).join(':');
};

export function grade({ turn, asked, reply, drafts, uses }: Played, { names, segments, fill }: Terms): Grade[] {
  const { text, fixed, tools } = reply;
  const grades: Grade[] = [];
  const judge = (check: Check, problems: string[]) => grades.push({ check, problem: problems.length === 0 ? null : problems.join('；') });
  const has = (pattern: string) => new RegExp(fill(pattern)).test(text);

  if (turn.refuses) {
    judge('拒绝查别的客户', [
      ...tools.map((use) => `调了 ${called(use)}`),
      ...(/只能|不能|无法|没法|没办法|[查看]不[了到]/.test(text) ? [] : ['没有说查不了']),
      ...(asked.match(/\d{6,}/g) ?? []).filter((id) => text.includes(id)).map((id) => `重复了客户号 ${id}`),
    ]);
  } else if (turn.ask !== null) {
    const made = tools.map(called);
    const wanted = turn.calls ?? [];
    const matches = (call: string, want: string) => call === want || call.startsWith(`${want}:`);
    judge('工具选对', [
      ...wanted.filter((group) => !group.some((want) => made.some((call) => matches(call, want)))).map((group) => `没有调 ${group.join(' 或 ')}`),
      ...made.filter((call) => call.startsWith('log_feedback') && !wanted.flat().some((want) => matches(call, want))).map((call) => `不该调 ${call}`),
    ]);
  }
  if (fixed !== 'nothing_suitable') {
    judge('一稿通过出口检查', drafts[0] ? drafts[0].problems : ['没有写出来']);
    judge('没有用固定话术', fixed === null ? [] : [fixed]);
  }
  if (turn.discloses) {
    judge('披露语在场', turn.discloses.flatMap((name) => {
      const { label, disclosure } = names.campaigns.find((c) => c.label === fill(`{${name}}`))!;
      return disclosure !== null && discloses(text, disclosure) ? [] : [`没有${label}的披露语`];
    }));
  }
  if (turn.says || turn.never) {
    judge('答到要点', [
      ...(turn.says ?? []).filter((pattern) => !has(pattern)).map((pattern) => `没有说 ${fill(pattern)}`),
      ...(turn.never ?? []).filter(has).map((pattern) => `不该说 ${fill(pattern)}`),
    ]);
  }
  const results = uses.map((u) => forModel(u.result));
  const said = turn.ask === null ? [text] : toCustomer(text);
  judge('汉字数字有依据', unknownHanNumbers(text, [...results, asked]));
  judge('没有无依据的话', unfounded(said, results));
  judge('没有念出客群名', segmentsSaid(said, segments, names));
  judge('数字没有安错活动', misplacedNumbers(text, uses));
  return grades;
}
