// 客户经理的助手：开场话术和追问，见实施计划第 12.1、12.2 节。主动联系和客户打进来的，提示词和开场各有一套。
// 一轮里的消息等有了回复再一次存进库，中途出错的不留下半截，接着问时上文总是完整的。
import { isDeepStrictEqual } from 'node:util';
import type { ChatCompletionMessageParam, ChatCompletionMessageToolCall, ChatCompletionToolMessageParam } from 'openai/resources';
import type { Pool } from 'pg';
import type { FixedReason, Proposal, Recommendations, RecommendedItem, Reply, Results, Submission, ToolUse } from '../api.ts';
import { ASSISTANT_MODEL } from '../config.ts';
import type { Llm } from '../llm/client.ts';
import { Rejected } from '../rejected.ts';
import { appointments } from '../outreach/standing.ts';
import type { Session } from '../session.ts';
import type { Catalog, Toolbox } from '../tools/tools.ts';
import { bookedAs, contradicts, dueFact, exitCheck, namesOf, openingCheck, type Caller, type Standing } from './exit-check.ts';
import { fixedReply } from './fixed-reply.ts';
import { fill, readPrompt } from './template.ts';

/** 一轮最多调几次模型，重写也算。 */
const MAX_CALLS = 4;
/** 一轮里等模型的时间，加起来不超过这么久。 */
const MODEL_TIMEOUT_MS = 30_000;

/** 系统提示词和工具定义在一个发布里不变，又在最前面，前缀缓存才能命中。电话是谁打的只有两种写法，各自不变。 */
export const systemPrompt = (campaigns: Catalog['campaigns'], outreach: boolean): string => fill(readPrompt('assistant/system.md'), {
  call: readPrompt(`assistant/${outreach ? 'call-outreach' : 'call-inbound'}.md`).trim(),
  campaigns: campaigns.map((c) => `- ${c.name} ${c.label}`).join('\n'),
});

/** 开场要先说的事由程序从证据里挑。让模型自己找，没有快到期的，它也会编一笔出来。caller 是主动联系时才有的。 */
export function openingPrompt(items: RecommendedItem[], caller: Caller | null = null): string {
  const due = dueFact(items);
  if (caller !== null) {
    return fill(readPrompt('assistant/opening.md'), {
      manager: caller.manager,
      // 约的时候写的事由是客户经理自己的话，不给模型，免得它念给客户听
      booked: caller.booked === null ? '' : `，再说${bookedAs(caller.booked)}；上次谈到哪里没有查到，不要说`,
      due: due === null ? '' : `先说客户关心的事：${due}，再`,
    }).trim();
  }
  return fill(readPrompt('assistant/opening-inbound.md'), {
    greeting: due === null ? '问好，感谢来电。' : `问好，感谢来电，然后先说客户关心的事：${due}。`,
  }).trim();
}

/** 编号、排位、发布号这些模型用不着，留着的话，里面的数字会让出口检查放过编造的数。 */
const HIDDEN = new Set(['id', 'rank', 'release', 'recommendation_id']);
/** 发给模型的样子。数字都带着单位，出口检查才分得出 3 级和 3%。 */
export const forModel = (result: unknown): string => JSON.stringify(result, (key, value: unknown) =>
  (HIDDEN.has(key) ? undefined : key === 'min_risk_level' && value !== null ? `${value} 级` : value));

const DATE_OR_TIME = /^(?:\d{4}-\d{2}-\d{2}|\d{2}:\d{2})$/;
/**
 * 动作里填的，哪几样给模型看。照客户经理的话抄来的文字（事由、备注、客户原话）不给，里面的数字会让出口检查放过编造的数。
 * 日期和时间要给：说“12 天后”的，日子由程序算，模型看得到才念得出来。
 */
const checkedFields = ({ params, fields }: Proposal) => fields.filter(({ value }) => !Object.values(params).includes(value) || DATE_OR_TIME.test(value));

/** 提议的结果，写给模型看。 */
const pending = (proposal: Proposal): string => JSON.stringify({
  proposed: proposal.label, status: '等客户经理确认，还没有写下', ...Object.fromEntries(checkedFields(proposal).map((f) => [f.label, f.value])),
});

/** 填的是或否的，只有登记联系的“接通”：写成“接通了”“没有接通”。 */
const saidOf = ({ label, value }: Proposal['fields'][number]) => (value === '是' ? `${label}了` : value === '否' ? `没有${label}` : value);
/** 客户经理这次谈话里提交过什么，写在问话前面。页面上自己点的，模型没有别的办法知道。 */
export const withSubmitted = (text: string, submitted: Submission[]): string => (submitted.length === 0 ? text
  : `（客户经理已经提交：${submitted.map((s) => [s.label, ...checkedFields(s).map(saidOf)].join('，')).join('；')}）\n${text}`);

/** 客户经理说过的话。 */
const saidIn = (messages: ChatCompletionMessageParam[]): string[] => messages.filter((m) => m.role === 'user').map((m) => m.content as string);
const resultsIn = (messages: ChatCompletionMessageParam[]): string[] =>
  messages.filter((m): m is ChatCompletionToolMessageParam => m.role === 'tool').map((m) => m.content as string);

/** 模型写过的一稿，和出口检查报出的问题。 */
export type Draft = { text: string; problems: string[] };

export type Turn = {
  /** 这一轮要存的消息，最后一条是给坐席看的回复。没有通过检查的稿子不在里面。 */
  messages: ChatCompletionMessageParam[];
  text: string;
  fixed: FixedReason | null;
  uses: ToolUse[];
  /** 提议的动作，还没有写。 */
  proposals: Proposal[];
  drafts: Draft[];
};

/** 模型能调的：查询马上有结果；动作只能提议，坐席确认了由页面提交。 */
export type Tools = { call: (name: string, args: unknown) => Promise<unknown>; propose: (name: string, args: unknown) => Promise<Proposal> };

type Start = {
  /** 这一轮开头的消息。开场时还有代模型调的那次 recommend。 */
  messages: ChatCompletionMessageParam[];
  uses: ToolUse[];
  /** 开场时是那次推荐，话术要按它查。追问时是空的。 */
  opening: Recommendations | null;
  /** 主动联系的，是谁打的电话。客户打进来的是空的。 */
  caller: Caller | null;
  standing: Standing;
};

/** 跑一轮：模型要查什么就查，直到它写出通过检查的回复，或者改用固定话术。 */
export async function converse(
  llm: Llm, catalog: Catalog, tools: Tools, history: ChatCompletionMessageParam[], start: Start,
): Promise<Turn> {
  const names = namesOf(catalog.semantics);
  const kept = [...start.messages];
  const uses = [...start.uses];
  const proposals: Proposal[] = [];
  const drafts: Draft[] = [];
  const messages: ChatCompletionMessageParam[] = [{ role: 'system', content: systemPrompt(catalog.campaigns, start.caller !== null) }, ...history, ...kept];
  const signal = AbortSignal.timeout(MODEL_TIMEOUT_MS);
  // 提交过的也是查得到的事：页面上自己约的日子，没有经过工具
  const results = () => [...resultsIn([...history, ...kept]), ...start.standing.submitted.map((s) => JSON.stringify(checkedFields(s)))];
  const finish = (text: string, fixed: FixedReason | null): Turn =>
    ({ messages: [...kept, { role: 'assistant', content: text }], text, fixed, uses, proposals, drafts });
  const giveUp = (reason: FixedReason) => finish(fixedReply(reason, uses, names, start.opening !== null, proposals, start.caller), reason);
  const check = (text: string) => {
    if (start.opening === null) return [...exitCheck(text, results(), names, { proposing: proposals.length > 0, heard: saidIn([...history, ...kept]) }), ...contradicts(text, start.standing, proposals, names)];
    const first = start.opening.items[0]!.campaign;
    const details = uses.filter((u) => u.name === 'campaign_detail' && u.result.campaign === first);
    return openingCheck(text, start.opening, details.map((u) => forModel(u.result)), names, start.caller);
  };

  const answer = async ({ id, function: { name, arguments: json } }: ChatCompletionMessageToolCall & { type: 'function' }) => {
    const reply = (content: string): ChatCompletionToolMessageParam => ({ role: 'tool', tool_call_id: id, content });
    let args: unknown;
    try {
      args = JSON.parse(json === '' ? '{}' : json);
    } catch {
      return { reply: reply(JSON.stringify({ error: '参数不是合法的 JSON' })) };
    }
    try {
      if (catalog.proposals.includes(name)) {
        const proposal = await tools.propose(name, args);
        return { reply: reply(pending(proposal)), proposal };
      }
      const result = await tools.call(name, args);
      return { reply: reply(forModel(result)), use: { name, args, result } as ToolUse };
    } catch (e) {
      // 参数不对的告诉模型，让它改；别的是系统出错，这一轮就不答了
      if (!(e instanceof Rejected)) throw e;
      return { reply: reply(JSON.stringify({ error: e.message })) };
    }
  };

  for (let calls = 1; calls <= MAX_CALLS; calls++) {
    let reply;
    try {
      reply = await llm({ purpose: 'assistant', model: ASSISTANT_MODEL, messages, tools: catalog.definitions, thinking: false, json: false }, signal);
    } catch {
      return giveUp('model_failed'); // 是什么错已经记在 app.llm_call 里
    }
    const wanted = (reply.message.tool_calls ?? []).filter((c) => c.type === 'function');
    if (wanted.length > 0) {
      if (calls === MAX_CALLS) break; // 查了也没有机会再答了
      const answers = await Promise.all(wanted.map(answer));
      uses.push(...answers.flatMap((a) => a.use ?? []));
      // 同样的提议说了两遍，坐席只用确认一次
      for (const { proposal } of answers) if (proposal && !proposals.some((p) => isDeepStrictEqual(p, proposal))) proposals.push(proposal);
      const round = [reply.message, ...answers.map((a) => a.reply)];
      kept.push(...round);
      messages.push(...round);
      continue;
    }
    const text = (reply.message.content ?? '').trim();
    const problems = reply.complete ? check(text) : ['回复没有写完'];
    drafts.push({ text, problems });
    if (problems.length === 0) return finish(text, null);
    if (drafts.length === 2 || calls === MAX_CALLS) return giveUp('check_failed');
    messages.push(reply.message, { role: 'user', content: fill(readPrompt('assistant/retry.md'), { problems: problems.map((p) => `- ${p}`).join('\n') }) });
  }
  return giveUp('too_many_calls');
}

/** 开场时代模型调的那次 recommend 的编号，库里凭它认出哪一轮是开场。 */
const OPENING = 'opening';
/** 存着的一条消息。给坐席看的回复才有 ms。 */
type Saved = { seq: number; body: ChatCompletionMessageParam; fixed: FixedReason | null; ms: number | null };

/** 已经有的开场话术。它的依据就是卡片，不再带一遍。 */
function openingIn(saved: Saved[]): Reply | null {
  const from = saved.findIndex(({ body }) => 'tool_calls' in body && body.tool_calls?.[0]?.id === OPENING);
  const said = from < 0 ? undefined : saved.slice(from).find((m) => m.ms !== null);
  return said ? { seq: said.seq, text: said.body.content as string, fixed: said.fixed, tools: [], proposals: [], ms: said.ms! } : null;
}

export function assistant(pool: Pool, toolbox: Toolbox, llm: Llm) {
  const toolsOf = (session: Session): Tools => ({
    call: (name, args) => toolbox.call(session, name as keyof Results, args), propose: (name, args) => toolbox.propose(session, name, args),
  });
  const savedIn = async (session: Session): Promise<Saved[]> =>
    (await pool.query<Saved>('SELECT seq, body, fixed, duration_ms AS ms FROM app.message WHERE session_id = $1 ORDER BY seq', [session.id])).rows;

  /** 主动联系的，开场要说自己是谁。名字由程序查，不让模型填。 */
  async function callerOf({ id, customerId, kind, campaign, operatorId }: Session): Promise<Caller | null> {
    if (kind !== 'outreach') return null;
    const { rows: [found] } = await pool.query<{ manager: string; today: string }>(
      'SELECT manager_name AS manager, as_of AS today FROM manager, app.active_run WHERE manager_id = $1', [operatorId]);
    if (!found) throw new Rejected(404, '没有这个工号，请重新签入');
    if (campaign !== null) return { manager: found.manager, booked: null };
    const [due] = await appointments(pool, { customer: customerId }, id);
    return { manager: found.manager, booked: due?.date === found.today ? 'today' : 'earlier' };
  }

  /** 存下这一轮，把推荐和念出它的那条回复连起来。返回那条回复是第几条消息。 */
  async function save(session: Session, after: number, turn: Turn, ms: number): Promise<number> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const last = turn.messages.length - 1;
      for (const [i, body] of turn.messages.entries()) {
        const about = i === last
          ? [turn.fixed, turn.fixed === 'nothing_suitable' ? null : ASSISTANT_MODEL, JSON.stringify(turn.drafts), ms, JSON.stringify(turn.proposals)]
          : [null, null, null, null, null];
        await client.query(
          'INSERT INTO app.message (session_id, seq, body, fixed, model, drafts, duration_ms, proposals) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
          [session.id, after + i + 1, JSON.stringify(body), ...about],
        );
      }
      const recommended = turn.uses.filter((u) => u.name === 'recommend').map((u) => u.result.recommendation_id);
      await client.query('UPDATE app.recommendation SET reply_seq = $1 WHERE recommendation_id = ANY($2)', [after + last + 1, recommended]);
      await client.query('COMMIT');
      return after + last + 1;
    } catch (e) {
      await client.query('ROLLBACK');
      if ((e as { code?: string }).code === '23505') throw new Rejected(409, '这次谈话还有一个问题没有答完，等它答完再问');
      throw e;
    } finally {
      client.release();
    }
  }

  async function reply(session: Session, history: ChatCompletionMessageParam[], started: number, make: () => Promise<Turn>): Promise<Reply> {
    const turn = await make();
    const ms = Math.round(performance.now() - started);
    const seq = await save(session, history.length, turn, ms);
    return { seq, text: turn.text, fixed: turn.fixed, tools: turn.uses, proposals: turn.proposals, ms };
  }

  return {
    /** 开场话术。推荐用页面刚取的那一次，念的和卡片上的是同一份。已经有了就还给那一条：页面没有收到时会再要一次。 */
    async open(session: Session): Promise<Reply> {
      const started = performance.now();
      const saved = await savedIn(session);
      const before = openingIn(saved);
      if (before) return before;
      const history = saved.map((m) => m.body);
      const { rows } = await pool.query<Recommendations>(
        `SELECT recommendation_id, as_of, release_id AS release, items, suppressed FROM app.recommendation
         WHERE session_id = $1 ORDER BY recommendation_id DESC LIMIT 1`, [session.id],
      );
      const result = rows[0] ?? await toolbox.call(session, 'recommend', {});
      const caller = await callerOf(session);
      const first = result.items[0];
      const messages: ChatCompletionMessageParam[] = [
        { role: 'user', content: first ? openingPrompt(result.items, caller) : `${caller ? '客户经理正要给这位客户打电话' : '来电已接通'}，查一下这位客户适合什么。` },
        { role: 'assistant', content: '', tool_calls: [{ id: OPENING, type: 'function', function: { name: 'recommend', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: OPENING, content: forModel(result) },
      ];
      const uses: ToolUse[] = [{ name: 'recommend', args: {}, result }];
      return reply(session, history, started, async () => {
        const catalog = await toolbox.catalog();
        if (!first) {
          const text = fixedReply('nothing_suitable', uses, namesOf(catalog.semantics), true, [], caller);
          return { messages: [...messages, { role: 'assistant', content: text }], text, fixed: 'nothing_suitable', uses, proposals: [], drafts: [] };
        }
        const propose = async () => { throw new Rejected(409, '开场还没有念，客户还没有答复，没有要提议的'); };
        return converse(llm, catalog, { call: toolsOf(session).call, propose }, history,
          { messages, uses, opening: result, caller, standing: { submitted: [], optedOut: false, waiting: [] } });
      });
    },

    /** 坐席追问。 */
    async ask(session: Session, text: string): Promise<Reply> {
      const started = performance.now();
      const [saved, caller, standing] = await Promise.all([savedIn(session), callerOf(session), toolbox.standing(session)]);
      const history = saved.map((m) => m.body);
      return reply(session, history, started, async () => converse(llm, await toolbox.catalog(), toolsOf(session), history,
        { messages: [{ role: 'user', content: withSubmitted(text, standing.submitted) }], uses: [], opening: null, caller, standing }));
    },
  };
}
export type Assistant = ReturnType<typeof assistant>;
