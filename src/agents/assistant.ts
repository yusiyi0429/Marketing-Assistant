// 客户经理的助手：开场话术和追问，见实施计划第 12.1、12.2 节。主动联系和客户来问，提示词差一段；只有主动联系的才有开场。
// 一轮里的消息等有了回复再一次存进库，中途出错的不留下半截，接着问时上文总是完整的。
import { isDeepStrictEqual } from 'node:util';
import type { ChatCompletionMessageParam, ChatCompletionMessageToolCall, ChatCompletionToolMessageParam } from 'openai/resources';
import type { Pool } from 'pg';
import { FLUCTUATIONS, type FixedReason, type Fluctuation, type Needs, type Proposal, type Recommendations, type RecommendedItem, type Reply, type Results, type Submission, type ToolUse } from '../api.ts';
import { ASSISTANT_MODEL } from '../config.ts';
import { yuan } from '../inquiry/fit.ts';
import { NOTHING } from '../inquiry/products.ts';
import type { Llm } from '../llm/client.ts';
import { OverBudget } from '../llm/limit.ts';
import { Rejected } from '../rejected.ts';
import { appointments } from '../outreach/standing.ts';
import type { Session } from '../session.ts';
import type { Catalog, Toolbox } from '../tools/tools.ts';
import { bookedAs, contradicts, dueFact, exitCheck, namesOf, openingCheck, type Caller, type Standing } from './exit-check.ts';
import { fixedOpening, fixedReply } from './fixed-reply.ts';
import { unsaid } from './needs-check.ts';
import { fill, readPrompt } from './template.ts';

/** 一轮最多调几次模型，重写也算。 */
const MAX_CALLS = 4;
/** 一轮里等模型的时间，加起来不超过这么久。 */
const MODEL_TIMEOUT_MS = 30_000;

/** 系统提示词和工具定义在一个发布里不变，又在最前面，前缀缓存才能命中。主动联系和客户来问只有两种写法，各自不变。 */
export const systemPrompt = (campaigns: Catalog['campaigns'], kind: Session['kind']): string => fill(readPrompt('assistant/system.md'), {
  call: readPrompt(`assistant/call-${kind}.md`).trim(),
  campaigns: campaigns.map((c) => `- ${c.name} ${c.label}`).join('\n'),
});

/** 开场要先说的事由程序从证据里挑。让模型自己找，没有快到期的，它也会编一笔出来。 */
export function openingPrompt(items: RecommendedItem[], caller: Caller): string {
  const due = dueFact(items);
  return fill(readPrompt('assistant/opening.md'), {
    manager: caller.manager,
    // 约的时候写的事由是客户经理自己的话，不给模型，免得它念给客户听
    booked: caller.booked === null ? '' : `，再说${bookedAs(caller.booked)}；上次谈到哪里没有查到，不要说`,
    due: due === null ? '' : `先说客户关心的事：${due}，再`,
  }).trim();
}

/** 编号、排位、发布号这些模型用不着，留着的话，里面的数字会让出口检查放过编造的数。 */
const HIDDEN = new Set(['id', 'rank', 'release', 'recommendation_id']);
/** 多久，说成话：26d 是 26 天，6m 是 6 个月。整年的两种说法都给，念哪一种都查得到。 */
function spanText(span: string): string {
  const [n, unit] = [Number(span.slice(0, -1)), span.at(-1)];
  if (unit === 'd') return `${n} 天`;
  const months = unit === 'y' ? n * 12 : n;
  return months % 12 === 0 ? `${months / 12} 年（${months} 个月）` : `${months} 个月`;
}
/** 等级、天数和金额在结果里只是一个数，照字段补上单位。 */
function withUnit(key: string, value: unknown): unknown {
  if (value === null) return null;
  switch (key) {
    case 'risk_level': case 'min_risk_level': return `${value as number} 级`;
    case 'term_days': return `${value as number} 天`;
    case 'amount': case 'min_amount': return yuan(value as number);
    case 'available_in': case 'needed_in': return spanText(value as string);
    case 'fluctuation': return FLUCTUATIONS[value as Fluctuation];
    default: return value;
  }
}
/** 发给模型的样子。数字都带着单位，出口检查才分得出 3 级和 3%。 */
export const forModel = (result: unknown): string => JSON.stringify(result, (key, value: unknown) => (HIDDEN.has(key) ? undefined : withUnit(key, value)));

const DATE_OR_TIME = /^(?:\d{4}-\d{2}-\d{2}|\d{2}:\d{2})$/;
/**
 * 动作里填的，哪几样给模型看。照客户经理的话抄来的文字（事由、备注、客户原话）不给，里面的数字会让出口检查放过编造的数。
 * 日期和时间要给：说“12 天后”的，日子由程序算，模型看得到才念得出来。产品名是从目录里选的，也给。
 */
const checkedFields = ({ params, fields }: Proposal, products: string[]) =>
  fields.filter(({ value }) => !Object.values(params).includes(value) || DATE_OR_TIME.test(value) || products.includes(value));

/** 提议的结果，写给模型看。 */
const pending = (proposal: Proposal, products: string[]): string => JSON.stringify({
  proposed: proposal.label, status: '等客户经理确认，还没有写下', ...Object.fromEntries(checkedFields(proposal, products).map((f) => [f.label, f.value])),
});

/** 填的是或否的，只有登记联系的“接通”：写成“接通了”“没有接通”。 */
const saidOf = ({ label, value }: Proposal['fields'][number]) => (value === '是' ? `${label}了` : value === '否' ? `没有${label}` : value);
/** 客户经理这次谈话里提交过什么，写在问话前面。页面上自己点的，模型没有别的办法知道。 */
export const withSubmitted = (text: string, submitted: Submission[], products: string[]): string => (submitted.length === 0 ? text
  : `（客户经理已经提交：${submitted.map((s) => [s.label, ...checkedFields(s, products).map(saidOf)].join('，')).join('；')}）\n${text}`);

/** 客户的需要现在填的是什么，一样都没有填的是空的。 */
const needsText = ({ amount, available_in: available, needed_in: needed, fluctuation }: Needs): string => [
  ...(amount === null ? [] : [yuan(amount)]), ...(available === null ? [] : [`${spanText(available)}后到手`]),
  ...(needed === null ? [] : [`${spanText(needed)}内要用`]), ...(fluctuation === null ? [] : [`能接受的波动：${FLUCTUATIONS[fluctuation]}`]),
].join('，');
/** 客户的需要写在问话前面。页面上自己填的，模型没有别的办法知道。 */
export const withNeeds = (text: string, needs: Needs): string => (needsText(needs) === '' ? text : `（客户的需要，现在填的是：${needsText(needs)}）\n${text}`);

/** 问话前面由程序写的那几行，不是客户经理说的。 */
const withoutNotes = (text: string): string => text.replace(/^（(?:客户的需要，现在填的是|客户经理已经提交)：.*）\n/gm, '');
const NEED_LABELS: Record<keyof Needs, string> = { amount: '金额', available_in: '钱什么时候到手', needed_in: '什么时候要用', fluctuation: '能接受的波动' };

/** 客户经理说过的话。 */
const saidIn = (messages: ChatCompletionMessageParam[]): string[] => messages.filter((m) => m.role === 'user').map((m) => m.content as string);
const resultsIn = (messages: ChatCompletionMessageParam[]): string[] =>
  messages.filter((m): m is ChatCompletionToolMessageParam => m.role === 'tool').map((m) => m.content as string);

/** 模型写过的一稿，和出口检查报出的问题。 */
export type Draft = { text: string; problems: string[] };

export type Turn = {
  /** 这一轮要存的消息，最后一条是给客户经理看的回复。没有通过检查的稿子不在里面。 */
  messages: ChatCompletionMessageParam[];
  text: string;
  fixed: FixedReason | null;
  uses: ToolUse[];
  /** 提议的动作，还没有写。 */
  proposals: Proposal[];
  drafts: Draft[];
};

/** 模型能调的：查询马上有结果；动作只能提议，客户经理确认了由页面提交。 */
export type Tools = { call: (name: string, args: unknown) => Promise<unknown>; propose: (name: string, args: unknown) => Promise<Proposal> };

type Start = {
  /** 这一轮开头的消息。开场时还有代模型调的那次 recommend。 */
  messages: ChatCompletionMessageParam[];
  uses: ToolUse[];
  kind: Session['kind'];
  /** 开场时是那次推荐和谁打的电话，话术要按它们查。追问时是空的。 */
  opening: { result: Recommendations; caller: Caller } | null;
  standing: Standing & { needs: Needs };
};

/** 跑一轮：模型要查什么就查，直到它写出通过检查的回复，或者改用固定话术。 */
export async function converse(
  llm: Llm, catalog: Catalog, tools: Tools, history: ChatCompletionMessageParam[], start: Start,
): Promise<Turn> {
  const names = namesOf(catalog.semantics, catalog.products);
  const { opening, standing } = start;
  const kept = [...start.messages];
  const uses = [...start.uses];
  const proposals: Proposal[] = [];
  const drafts: Draft[] = [];
  const messages: ChatCompletionMessageParam[] = [{ role: 'system', content: systemPrompt(catalog.campaigns, start.kind) }, ...history, ...kept];
  const signal = AbortSignal.timeout(MODEL_TIMEOUT_MS);
  // 提交过的、填好的需要也是查得到的事：页面上自己约的日子、填的金额，没有经过工具
  const results = () => [...resultsIn([...history, ...kept]), ...standing.submitted.map((s) => JSON.stringify(checkedFields(s, catalog.products))), JSON.stringify(needsText(standing.needs))];
  const finish = (text: string, fixed: FixedReason | null): Turn =>
    ({ messages: [...kept, { role: 'assistant', content: text }], text, fixed, uses, proposals, drafts });
  const giveUp = (reason: FixedReason) => finish(opening === null ? fixedReply(uses, names, proposals) : fixedOpening(opening.result, opening.caller), reason);
  const check = (text: string) => {
    if (opening === null) {
      const about = { proposing: proposals.length > 0, heard: saidIn([...history, ...kept]), inquiry: start.kind === 'inquiry' };
      return [...exitCheck(text, results(), names, about), ...contradicts(text, standing, proposals, names)];
    }
    const first = opening.result.items[0]!.campaign;
    const details = uses.filter((u) => u.name === 'campaign_detail' && u.result.campaign === first);
    return openingCheck(text, opening.result, details.map((u) => forModel(u.result)), names, opening.caller);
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
        return { reply: reply(pending(proposal, catalog.products)), proposal };
      }
      // 客户经理没有说过的需要，不照它找，也不存进这次谈话
      const made = name === 'find_products' ? unsaid(args, saidIn([...history, ...kept]).map(withoutNotes), catalog.products, standing.needs) : [];
      const result = await tools.call(name, made.length === 0 ? args : Object.fromEntries(Object.entries(args as object).filter(([key]) => !made.includes(key as keyof Needs))));
      const told = made.length === 0 ? result : { ...result as object, not_said: `客户经理没有说过，没有照它找：${made.map((key) => NEED_LABELS[key]).join('，')}` };
      return { reply: reply(forModel(told)), use: { name, args, result } as ToolUse };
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
    } catch (e) {
      return giveUp(e instanceof OverBudget ? 'over_budget' : 'model_failed'); // 是什么错已经记在 app.llm_call 里
    }
    const wanted = (reply.message.tool_calls ?? []).filter((c) => c.type === 'function');
    if (wanted.length > 0) {
      if (calls === MAX_CALLS) break; // 查了也没有机会再答了
      const answers = await Promise.all(wanted.map(answer));
      uses.push(...answers.flatMap((a) => a.use ?? []));
      // 同样的提议说了两遍，客户经理只用确认一次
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
/** 存着的一条消息。给客户经理看的回复才有 ms。 */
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

  /** 开场要说自己是谁。名字由程序查，不让模型填。 */
  async function callerOf({ id, customerId, campaign, operatorId }: Session): Promise<Caller> {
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
      if (session.kind === 'inquiry') throw new Rejected(409, '客户来问的不用开场，直接问助手就行');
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
        { role: 'user', content: first ? openingPrompt(result.items, caller) : '客户经理正要给这位客户打电话，查一下这位客户适合什么。' },
        { role: 'assistant', content: '', tool_calls: [{ id: OPENING, type: 'function', function: { name: 'recommend', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: OPENING, content: forModel(result) },
      ];
      const uses: ToolUse[] = [{ name: 'recommend', args: {}, result }];
      return reply(session, history, started, async () => {
        const catalog = await toolbox.catalog();
        if (!first) {
          const text = fixedOpening(result, caller);
          return { messages: [...messages, { role: 'assistant', content: text }], text, fixed: 'nothing_suitable', uses, proposals: [], drafts: [] };
        }
        const propose = async () => { throw new Rejected(409, '开场还没有念，客户还没有答复，没有要提议的'); };
        return converse(llm, catalog, { call: toolsOf(session).call, propose }, history,
          { messages, uses, kind: session.kind, opening: { result, caller }, standing: { submitted: [], optedOut: false, waiting: [], needs: NOTHING } });
      });
    },

    /** 客户经理追问。 */
    async ask(session: Session, text: string): Promise<Reply> {
      const started = performance.now();
      const [saved, standing] = await Promise.all([savedIn(session), toolbox.standing(session)]);
      const history = saved.map((m) => m.body);
      return reply(session, history, started, async () => {
        const catalog = await toolbox.catalog();
        const content = withSubmitted(withNeeds(text, standing.needs), standing.submitted, catalog.products);
        return converse(llm, catalog, toolsOf(session), history, { messages: [{ role: 'user', content }], uses: [], kind: session.kind, opening: null, standing });
      });
    },
  };
}
export type Assistant = ReturnType<typeof assistant>;
