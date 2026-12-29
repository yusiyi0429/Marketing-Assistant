// 一通来电的状态：接通、话术、追问、记结果、挂断。页面和服务说话只在这里。
import { useRef, useState } from 'react';
import { FIXED_REASONS, type Customer, type Outcome, type RecommendedItem, type Recommendations, type Reply, type Results } from '../../src/api.ts';
import { get, post } from './http.ts';

/** 助手写的一段话。两样都是空的，是还在等。 */
export type Said = { reply: Reply | null; error: string | null };
export type Asked = Said & { question: string };
export type Call = {
  /** 第几通。晚到的结果凭它找回自己那一通。 */
  no: number;
  customerId: string;
  session: string;
  /** 点接听的时刻，performance.now()。 */
  since: number;
  /** 挂断的时刻。 */
  until: number | null;
  customer: Customer;
  cards: Recommendations;
  /** 各活动的话术。开场讲的是排第一的活动，记在它名下；什么都没有推荐的，记在空名下。 */
  scripts: Record<string, Said>;
  asked: Asked[];
  /** 客户的答复。点了就先显示，feedback_id 是 0 的还在存。 */
  outcomes: Record<string, { outcome: Outcome; feedback_id: number } | undefined>;
  /** 结果没有记下来的活动，和原因。 */
  unsaved: Record<string, string | undefined>;
};

const PENDING: Said = { reply: null, error: null };
export const isPending = ({ reply, error }: Said) => reply === null && error === null;
const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** 排在后面的活动没有写成时，服务回的固定话术是说给坐席的，不能念。当成没有写成，照活动原文讲。 */
const scriptOf = (said: Said): Said => (said.reply !== null && said.reply.fixed !== null ? { reply: null, error: FIXED_REASONS[said.reply.fixed] } : said);

export function useCall() {
  /** 打开页面以来的每一通，新的在前。 */
  const [calls, setCalls] = useState<Call[]>([]);
  /** 画面上是第几通。空的是在等来电。 */
  const [current, setCurrent] = useState<number | null>(null);
  /** 正在接的客户号。 */
  const [connecting, setConnecting] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const count = useRef(0);
  /** 各通来电最后发出去的一句。 */
  const last = useRef(new Map<string, Promise<unknown>>());
  const call = calls.find((c) => c.no === current) ?? null;

  const update = (no: number, change: (c: Call) => Partial<Call>) => setCalls((all) => all.map((c) => (c.no === no ? { ...c, ...change(c) } : c)));
  /** 坐席自己点的和助手代记的，哪个先回来不一定，以后记的为准。 */
  const mark = (no: number, campaign: string, { outcome, feedback_id }: Results['log_feedback']) => update(no, ({ outcomes }) =>
    ((outcomes[campaign]?.feedback_id ?? 0) > feedback_id ? {} : { outcomes: { ...outcomes, [campaign]: { outcome, feedback_id } } }));

  /** 不写 text 是要开场话术。同一通来电服务一次只答一句，后面的排着队，坐席不用等。 */
  function say(session: string, text?: string): Promise<Said> {
    const said = (last.current.get(session) ?? Promise.resolve()).then(() => post<Reply>(`/api/sessions/${session}/messages`, { text }))
      .then((reply) => ({ reply, error: null }), (e: unknown) => ({ reply: null, error: reasonOf(e) }));
    last.current.set(session, said);
    return said;
  }


  async function answer(customerId: string) {
    if (connecting !== null) return;
    const no = ++count.current;
    const since = performance.now();
    setConnecting(customerId);
    setRefused(null);
    try {
      const { session_id: session } = await post<{ session_id: string }>('/api/sessions', { customer_id: customerId });
      const [cards, customer] = await Promise.all([get<Recommendations>(`/api/sessions/${session}/recommendations`), get<Customer>(`/api/sessions/${session}/customer`)]);
      const first = cards.items[0]?.campaign ?? '';
      setCalls((all) => [{ no, customerId, session, since, until: null, customer, cards, scripts: { [first]: PENDING }, asked: [], outcomes: {}, unsaved: {} }, ...all]);
      setCurrent(no);
      void say(session).then((said) => update(no, ({ scripts }) => ({ scripts: { ...scripts, [first]: said } })));
    } catch (e) {
      setRefused(reasonOf(e));
    } finally {
      setConnecting(null);
    }
  }

  /**
   * 要一个活动的话术。排第一的就是开场，服务已经写过的会还给原来那一条。
   * 后面的要说清只讲这一个：话里带出前一个活动的名字，出口检查就要求把那一个的披露语也写全。
   */
  async function write({ campaign, label, rank }: RecommendedItem) {
    const { no, session } = call!;
    update(no, ({ scripts }) => ({ scripts: { ...scripts, [campaign]: PENDING } }));
    const said = rank === 1 ? await say(session) : scriptOf(await say(session, `写一段介绍${label}的话术，不用问好，直接从这个活动讲起，别的活动一个字都不提`));
    update(no, ({ scripts }) => ({ scripts: { ...scripts, [campaign]: said } }));
  }

  /** 坐席追问。上一次没有答上来的不留。 */
  async function ask(question: string) {
    const { no, session } = call!;
    const waiting: Asked = { question, ...PENDING };
    update(no, ({ asked }) => ({ asked: [...asked.filter((x) => x.error === null), waiting] }));
    const said = await say(session, question);
    update(no, ({ asked }) => ({ asked: asked.map((x) => (x === waiting ? { question, ...said } : x)) }));
    // 助手替坐席记下的，活动旁边也要看得见
    for (const use of said.reply?.tools ?? []) if (use.name === 'log_feedback') mark(no, (use.args as { campaign: string }).campaign, use.result);
  }

  /** 记一个结果。先显示出来，存不下来再退回原来的。存下了没有。 */
  async function record(campaign: string, outcome: Outcome): Promise<boolean> {
    const { no, session, outcomes: { [campaign]: before } } = call!;
    if (before?.feedback_id === 0) return false; // 上一次点的还没存完
    update(no, ({ outcomes, unsaved }) => ({ outcomes: { ...outcomes, [campaign]: { outcome, feedback_id: 0 } }, unsaved: { ...unsaved, [campaign]: undefined } }));
    try {
      mark(no, campaign, await post<Results['log_feedback']>(`/api/sessions/${session}/feedback`, { campaign, outcome }));
      return true;
    } catch (e) {
      // 这中间助手代记了一次的，留着助手记的
      update(no, ({ outcomes, unsaved }) => ({ outcomes: outcomes[campaign]?.feedback_id === 0 ? { ...outcomes, [campaign]: before } : outcomes, unsaved: { ...unsaved, [campaign]: reasonOf(e) } }));
      return false;
    }
  }

  /** 挂断。没有记的记成未提及；有记不下来的就留在这一通，好补上。 */
  async function hangUp() {
    const { no, cards, outcomes } = call!;
    update(no, () => ({ until: performance.now() }));
    const saved = await Promise.all(cards.items.map(({ campaign }) => outcomes[campaign] !== undefined || record(campaign, 'not_mentioned')));
    if (saved.every(Boolean)) setCurrent(null);
  }

  /** open 换到第几通，空的是回去等来电。 */
  return { call, ended: calls.filter((c) => c.until !== null), connecting, refused, answer, open: setCurrent, write, ask, record, hangUp };
}
export type Desk = ReturnType<typeof useCall>;
