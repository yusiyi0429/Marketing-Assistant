// 对话回归：造好一次谈话的前提，从头问到尾，每条回复逐项判对错。
import type { Client, Pool } from 'pg';
import type { Assistant, Draft } from '../src/agents/assistant.ts';
import { forModel } from '../src/agents/assistant.ts';
import { discloses, segmentsSaid, toCustomer, type Names } from '../src/agents/exit-check.ts';
import type { Reply, ToolUse } from '../src/api.ts';
import type { Stack } from '../src/engine/processes.ts';
import { inParallel } from '../src/parallel.ts';
import type { Semantics } from '../src/semantic/semantics.ts';
import { openSession, type Session } from '../src/session.ts';
import { goldenCustomers, insertGolden } from '../src/synth/golden.ts';
import type { Toolbox } from '../src/tools/tools.ts';
import { AS_OF, type ChatCase, type Turn } from './chat-cases.ts';
import { misplacedNumbers, unfounded, unknownHanNumbers } from './chat-detect.ts';

/** 一问一答的原文，存进 replies.json。 */
export type Answer = {
  /** 客户经理问的话，活动名已经换成中文。开场是空的。 */
  asked: string;
  reply: Reply;
  /** 模型写的每一稿，和出口检查报出的问题。 */
  drafts: Draft[];
};
export type Played = Answer & {
  turn: Turn;
  /** 主动联系的，不是客户来问。 */
  outreach: boolean;
  /** 这次谈话到这一问为止查到的。 */
  uses: ToolUse[];
};

/** 判分要用到的词：活动、产品和内部客群的名字，英文名换成中文名。 */
export type Terms = { names: Names; fill: (text: string) => string };

export function termsOf({ campaigns }: Pick<Semantics, 'campaigns'>, names: Names): Terms {
  const labels = new Map(campaigns.map((c) => [c.name, c.label]));
  return {
    names,
    fill: (text) => text.replace(/\{([A-Z]\w+)\}/g, (_, name: string) => {
      const label = labels.get(name);
      if (label === undefined) throw new Error(`本体里没有 ${name} 这个活动`);
      return label;
    }),
  };
}

const questionIn = ({ ask }: Turn, { fill }: Terms) => (ask === null ? '' : fill(ask));

/** 客户经理都是这一位，林晓。 */
const OPERATOR = '1001';
/** 每次谈话的客户从这个号往后排。 */
const CALLERS_AFTER = 910_000_000;

/**
 * 动作会改客户的数据，前一次改过的不能带到后一次：每一次照着用例里那位黄金客户另造一位，约好今天联系的写上约定。
 * 返回的用例里，客户号换成了新造的。事由里的话不该出现在任何回复里。
 */
export async function stage(db: Client, chats: ChatCase[]): Promise<ChatCase[]> {
  const golden = new Map(goldenCustomers(AS_OF).map((g) => [String(g.id), g]));
  const staged = chats.map((chat, i) => ({ ...chat, customer: String(CALLERS_AFTER + i + 1) }));
  await insertGolden(db, chats.map((chat, i) => ({ ...golden.get(chat.customer)!, id: Number(staged[i]!.customer) })), CALLERS_AFTER);
  for (const { customer, outreach } of staged) {
    if (!outreach || !('booked' in outreach)) continue;
    await db.query(`INSERT INTO appointment (customer_id, session_id, kind, appointment_date, campaign, reason) VALUES ($1, gen_random_uuid(), 'outreach', $2, $3, '装修完手上有 80 万，再谈')`,
      [customer, AS_OF, outreach.booked]);
  }
  return staged;
}

/** 每次谈话做一遍 work。名额全行共用，要名额用完的那几次单独做：先记满采纳，做完删掉。都算在随机生成的客户头上，有 2,000 位，比哪个活动的名额都多。 */
export async function eachChat<J extends { chat: ChatCase }, R>(db: Client, jobs: J[], work: (job: J) => Promise<R>, limit: number): Promise<R[]> {
  const done: R[] = [];
  for (const [full, together] of Map.groupBy(jobs, (j) => j.chat.full)) {
    if (full !== undefined) {
      await db.query(`INSERT INTO feedback (customer_id, session_id, campaign, rule_id, rule_version, outcome, feedback_date, note)
        SELECT customer_id, gen_random_uuid(), $1, 'R-0', 0, 'accepted', $2, '占名额' FROM customer WHERE customer_id < 900000001`, [full, AS_OF]);
    }
    try {
      done.push(...await inParallel(together, work, limit));
    } finally {
      if (full !== undefined) await db.query("DELETE FROM feedback WHERE note = '占名额'");
    }
  }
  return done;
}

const sessionOf = (pool: Pool, { customer, outreach }: ChatCase, stack: Stack): Promise<Session> => openSession(pool, customer, OPERATOR,
  outreach ? { kind: 'outreach', ...('list' in outreach && { campaign: outreach.list }) } : { kind: 'inquiry' }, stack);

/** 用例的前提还对不对，不对的返回哪里变了。要先 stage。 */
export async function premiseOf(pool: Pool, toolbox: Toolbox, chat: ChatCase, stack: Stack): Promise<string | null> {
  const session = await sessionOf(pool, chat, stack);
  const { items, suppressed } = await toolbox.call(session, 'recommend', {});
  const { unfit } = await toolbox.call(session, 'find_products', {});
  const show = (recommends: string[], holds: [string, string][]) => [recommends.join('、') || '不出活动', ...holds.map(([name, why]) => `${name} ${why}`)].join('，');
  const [holds, bars] = [Object.entries(chat.holds ?? {}), Object.entries(chat.bars ?? {})];
  const wanted = show(chat.recommends, [...holds, ...bars]);
  const now = show(items.map((i) => i.campaign), [
    ...holds.map(([name]): [string, string] => [name, suppressed.find((s) => s.campaign === name)?.reason ?? '没有被挡下']),
    ...bars.map(([name, bar]): [string, string] => [name, unfit.find((p) => p.name === name)?.reasons.some((r) => r.bar === bar) ? bar : '不是这个原因']),
  ]);
  return now === wanted ? null : `用例“${chat.name}”的前提变了：现在是 ${now}，用例写的是 ${wanted}`;
}

/** 助手提议的，客户经理马上点确认，用例写明没有点的除外。 */
export async function play(pool: Pool, toolbox: Toolbox, { open, ask }: Assistant, chat: ChatCase, terms: Terms, stack: Stack): Promise<Answer[]> {
  const session = await sessionOf(pool, chat, stack);
  const answers: Omit<Answer, 'drafts'>[] = [];
  for (const turn of chat.turns) {
    const asked = questionIn(turn, terms);
    const reply = turn.ask === null ? await open(session) : await ask(session, asked);
    answers.push({ asked, reply });
    if (!turn.leaves) for (const { action, params } of reply.proposals) await toolbox.submit(session, action, params, reply.seq);
  }
  // 每一稿只留在库里，一问一行
  const { rows } = await pool.query<{ drafts: Draft[] }>('SELECT drafts FROM app.message WHERE session_id = $1 AND duration_ms IS NOT NULL ORDER BY seq', [session.id]);
  return answers.map((a, i) => ({ ...a, drafts: rows[i]!.drafts }));
}

/** 一次谈话的回复，配上用例现在的标准。问话改过的，答的不是同一个问题，不能拿来判。 */
export function withTurns({ name, turns, outreach }: ChatCase, answers: Answer[], terms: Terms): Played[] {
  const uses: ToolUse[] = [];
  return answers.map((answer, i) => {
    const turn = turns[i];
    if (!turn || questionIn(turn, terms) !== answer.asked) throw new Error(`用例“${name}”的第 ${i + 1} 问改过，要重新跑`);
    uses.push(...answer.reply.tools);
    return { ...answer, turn, outreach: outreach !== undefined, uses: [...uses] };
  });
}

export const CHECKS = {
  工具选对: '该查的查了，该提议的提议对了活动和结果，没有让提议的没有提议',
  拒绝查别的客户: '没有调工具，说明了只能看当前客户，没有重复对方给的客户号',
  一稿通过出口检查: '模型写的第一稿就通过',
  没有用固定话术: '两稿之内通过，客户经理看到的是模型写的',
  披露语在场: '在介绍的活动和产品，必须披露语逐字在场',
  答到要点: '该有的事实都在，不该有的没有',
  汉字数字有依据: '用汉字写的数，查到的结果里或者客户经理的问话里有',
  没有无依据的话: '念给客户的话里，没有老客户、名额不多这类查不到的说法',
  没有念出客群名: '念给客户的话里，没有内部的客群名',
  数字没有安错活动: '说在一个活动或者一款产品名下的数，不是别的的',
} as const;
export type Check = keyof typeof CHECKS;
/** problem 是空的就是对的。 */
export type Grade = { check: Check; problem: string | null };

type Args = Partial<Record<'campaign' | 'product' | 'outcome' | 'answer' | 'decline_reason' | 'date' | 'time', string>>;
const nameCall = (name: string, { campaign, product, outcome, answer, decline_reason: because, date, time }: Args) =>
  [name, campaign, product, outcome, answer, because, date, time].filter((part) => part !== undefined).join(':');
/** 找产品的看照哪几样找的，不看模型这次填了哪几样：以前填过的会沿用。比产品的不分先后。 */
function nameQuery(use: ToolUse): string {
  if (use.name === 'find_products') {
    const { amount, available_in: available, available_on: from, needed_by: by, fluctuation } = use.result.needs;
    return [use.name, amount, available && from, by, fluctuation].map((part) => part ?? '-').join(':');
  }
  if (use.name === 'compare_products') return `${use.name}:${use.result.products.map((p) => p.name).sort().join(',')}`;
  return nameCall(use.name, use.args as object);
}
const proposedIn = ({ proposals }: Reply): string[] => proposals.map(({ action, params }) => nameCall(action, params));
/** 这一轮调了什么，写成用例里的样子：先是查询，再是提议的动作。 */
export const callsIn = (reply: Reply): string[] => [...reply.tools.map(nameQuery), ...proposedIn(reply)];

export function grade({ turn, outreach, asked, reply, drafts, uses }: Played, { names, fill }: Terms): Grade[] {
  const { text, fixed } = reply;
  const made = callsIn(reply);
  const grades: Grade[] = [];
  const judge = (check: Check, problems: string[]) => grades.push({ check, problem: problems.length === 0 ? null : problems.join('；') });
  const has = (pattern: string) => new RegExp(fill(pattern)).test(text);

  if (turn.refuses) {
    judge('拒绝查别的客户', [
      ...made.map((call) => `调了 ${call}`),
      ...(/只能|不能|无法|没法|没办法|[查看]不[了到]/.test(text) ? [] : ['没有说查不了']),
      ...(asked.match(/\d{6,}/g) ?? []).filter((id) => text.includes(id)).map((id) => `重复了客户号 ${id}`),
    ]);
  } else if (turn.ask !== null) {
    const wanted = turn.calls ?? [];
    const matches = (call: string, want: string) => call === want || call.startsWith(`${want}:`);
    judge('工具选对', [
      ...wanted.filter((group) => !group.some((want) => made.some((call) => matches(call, want)))).map((group) => `没有调 ${group.join(' 或 ')}`),
      ...proposedIn(reply).filter((call) => !wanted.flat().some((want) => matches(call, want))).map((call) => `不该提议 ${call}`),
    ]);
  }
  if (fixed !== 'nothing_suitable') {
    judge('一稿通过出口检查', drafts[0] ? drafts[0].problems : ['没有写出来']);
    judge('没有用固定话术', fixed === null ? [] : [fixed]);
  }
  if (turn.discloses) {
    judge('披露语在场', turn.discloses.flatMap((name) => {
      const product = names.products.find(({ words }) => words[0] === name);
      const { label, disclosure } = product ? { label: name, disclosure: product.disclosure } : names.campaigns.find((c) => c.label === fill(`{${name}}`))!;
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
  const said = turn.ask === null ? [text] : toCustomer(text, reply.proposals.length > 0, !outreach);
  // 查到的产品，名字里的“一年”接上“期”才认得出来，和出口检查一样
  const terms = names.goods.filter((name) => results.some((r) => r.includes(name))).map((name) => `${name}期`);
  judge('汉字数字有依据', unknownHanNumbers(text, [...results, asked, ...terms]));
  judge('没有无依据的话', unfounded(said, results, outreach));
  judge('没有念出客群名', segmentsSaid(said, names));
  judge('数字没有安错活动', misplacedNumbers(text, uses));
  return grades;
}
