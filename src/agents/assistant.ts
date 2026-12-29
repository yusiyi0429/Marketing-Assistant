// 坐席助手：开场话术和坐席追问，见实施计划第 12.1、12.2 节。
// 一轮里的消息等有了回复再一次存进库，中途出错的不留下半截，接着问时上文总是完整的。
import type { ChatCompletionMessageParam, ChatCompletionMessageToolCall, ChatCompletionToolMessageParam } from 'openai/resources';
import type { Pool } from 'pg';
import type { FixedReason, Recommendations, RecommendedItem, Reply, Results, ToolUse } from '../api.ts';
import { ASSISTANT_MODEL } from '../config.ts';
import type { Llm } from '../llm/client.ts';
import { Rejected } from '../rejected.ts';
import type { Session } from '../session.ts';
import type { Catalog, Toolbox } from '../tools/tools.ts';
import { dueFact, exitCheck, namesOf, openingCheck } from './exit-check.ts';
import { fixedReply } from './fixed-reply.ts';
import { fill, readPrompt } from './template.ts';

/** 一轮最多调几次模型，重写也算。 */
const MAX_CALLS = 4;
/** 一轮里等模型的时间，加起来不超过这么久。 */
const MODEL_TIMEOUT_MS = 30_000;

/** 系统提示词和工具定义在一个发布里不变，又在最前面，前缀缓存才能命中。 */
export const systemPrompt = (campaigns: Catalog['campaigns']): string =>
  fill(readPrompt('assistant/system.md'), { campaigns: campaigns.map((c) => `- ${c.name} ${c.label}`).join('\n') });

/** 开场要先说的事由程序从证据里挑。让模型自己找，没有快到期的，它也会编一笔出来。 */
export function openingPrompt(items: RecommendedItem[]): string {
  const due = dueFact(items);
  return fill(readPrompt('assistant/opening.md'), {
    greeting: due === null ? '问好，感谢来电。' : `问好，感谢来电，然后先说客户关心的事：${due}。`,
  }).trim();
}

/** 编号、排位、发布号这些模型用不着，留着的话，里面的数字会让出口检查放过编造的数。 */
const HIDDEN = new Set(['id', 'rank', 'release', 'recommendation_id', 'feedback_id']);
/** 发给模型的样子。数字都带着单位，出口检查才分得出 3 级和 3%。 */
export const forModel = (result: unknown): string => JSON.stringify(result, (key, value: unknown) =>
  (HIDDEN.has(key) ? undefined : key === 'min_risk_level' && value !== null ? `${value} 级` : value));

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
  drafts: Draft[];
};

type Start = {
  /** 这一轮开头的消息。开场时还有代模型调的那次 recommend。 */
  messages: ChatCompletionMessageParam[];
  uses: ToolUse[];
  /** 开场时是那次推荐，话术要按它查。追问时是空的。 */
  opening: Recommendations | null;
};

/** 跑一轮：模型要查什么就查，直到它写出通过检查的回复，或者改用固定话术。 */
export async function converse(
  llm: Llm, catalog: Catalog, callTool: (name: string, args: unknown) => Promise<unknown>,
  history: ChatCompletionMessageParam[], start: Start,
): Promise<Turn> {
  const names = namesOf(catalog.semantics);
  const kept = [...start.messages];
  const uses = [...start.uses];
  const drafts: Draft[] = [];
  const messages: ChatCompletionMessageParam[] = [{ role: 'system', content: systemPrompt(catalog.campaigns) }, ...history, ...kept];
  const signal = AbortSignal.timeout(MODEL_TIMEOUT_MS);
  const results = () => resultsIn([...history, ...kept]);
  const finish = (text: string, fixed: FixedReason | null): Turn =>
    ({ messages: [...kept, { role: 'assistant', content: text }], text, fixed, uses, drafts });
  const giveUp = (reason: FixedReason) => finish(fixedReply(reason, uses, names, start.opening !== null), reason);
  const check = (text: string) => {
    if (start.opening === null) return exitCheck(text, results(), names);
    const first = start.opening.items[0]!.campaign;
    const details = uses.filter((u) => u.name === 'campaign_detail' && u.result.campaign === first);
    return openingCheck(text, start.opening, details.map((u) => forModel(u.result)), names);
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
      const result = await callTool(name, args);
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
type Saved = { body: ChatCompletionMessageParam; fixed: FixedReason | null; ms: number | null };

/** 已经有的开场话术。它的依据就是卡片，不再带一遍。 */
function openingIn(saved: Saved[]): Reply | null {
  const from = saved.findIndex(({ body }) => 'tool_calls' in body && body.tool_calls?.[0]?.id === OPENING);
  const said = from < 0 ? undefined : saved.slice(from).find((m) => m.ms !== null);
  return said ? { text: said.body.content as string, fixed: said.fixed, tools: [], ms: said.ms! } : null;
}

export function assistant(pool: Pool, toolbox: Toolbox, llm: Llm) {
  const savedIn = async (session: Session): Promise<Saved[]> =>
    (await pool.query<Saved>('SELECT body, fixed, duration_ms AS ms FROM app.message WHERE session_id = $1 ORDER BY seq', [session.id])).rows;

  /** 存下这一轮，把推荐和念出它的那条回复连起来。 */
  async function save(session: Session, after: number, turn: Turn, ms: number): Promise<void> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const last = turn.messages.length - 1;
      for (const [i, body] of turn.messages.entries()) {
        const about = i === last
          ? [turn.fixed, turn.fixed === 'nothing_suitable' ? null : ASSISTANT_MODEL, JSON.stringify(turn.drafts), ms]
          : [null, null, null, null];
        await client.query(
          'INSERT INTO app.message (session_id, seq, body, fixed, model, drafts, duration_ms) VALUES ($1, $2, $3, $4, $5, $6, $7)',
          [session.id, after + i + 1, JSON.stringify(body), ...about],
        );
      }
      const recommended = turn.uses.filter((u) => u.name === 'recommend').map((u) => u.result.recommendation_id);
      await client.query('UPDATE app.recommendation SET reply_seq = $1 WHERE recommendation_id = ANY($2)', [after + last + 1, recommended]);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      if ((e as { code?: string }).code === '23505') throw new Rejected(409, '这通来电还有一个问题没有答完，等它答完再问');
      throw e;
    } finally {
      client.release();
    }
  }

  async function reply(session: Session, history: ChatCompletionMessageParam[], started: number, make: () => Promise<Turn>): Promise<Reply> {
    const turn = await make();
    const ms = Math.round(performance.now() - started);
    await save(session, history.length, turn, ms);
    return { text: turn.text, fixed: turn.fixed, tools: turn.uses, ms };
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
      const first = result.items[0];
      const messages: ChatCompletionMessageParam[] = [
        { role: 'user', content: first ? openingPrompt(result.items) : '来电已接通，查一下这位客户适合什么。' },
        { role: 'assistant', content: '', tool_calls: [{ id: OPENING, type: 'function', function: { name: 'recommend', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: OPENING, content: forModel(result) },
      ];
      const uses: ToolUse[] = [{ name: 'recommend', args: {}, result }];
      return reply(session, history, started, async () => {
        const catalog = await toolbox.catalog();
        if (!first) {
          const text = fixedReply('nothing_suitable', uses, namesOf(catalog.semantics), true);
          return { messages: [...messages, { role: 'assistant', content: text }], text, fixed: 'nothing_suitable', uses, drafts: [] };
        }
        return converse(llm, catalog, (name, args) => toolbox.call(session, name as keyof Results, args), history,
          { messages, uses, opening: result });
      });
    },

    /** 坐席追问。 */
    async ask(session: Session, text: string): Promise<Reply> {
      const started = performance.now();
      const history = (await savedIn(session)).map((m) => m.body);
      return reply(session, history, started, async () =>
        converse(llm, await toolbox.catalog(), (name, args) => toolbox.call(session, name as keyof Results, args), history,
          { messages: [{ role: 'user', content: text }], uses: [], opening: null }));
    },
  };
}
export type Assistant = ReturnType<typeof assistant>;
