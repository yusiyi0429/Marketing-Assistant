// 一通来电的状态：接通、话术、追问、提交动作、挂断。页面和服务说话只在这里。
import { useRef, useState } from 'react';
import { FIXED_REASONS, OUTCOMES, type Customer, type Operator, type Outcome, type Proposal, type RecommendedItem, type Recommendations, type Reply } from '../../src/api.ts';
import { get, post, Refused } from './http.ts';

/** 助手写的一段话。两样都是空的，是还在等。 */
export type Said = { reply: Reply | null; error: string | null };
/** 坐席点过的一次提交。from 是助手在哪条回复里提议的第几个，自己点的没有。 */
type Attempt = { action: string; params: Proposal['params']; from?: { reply: Reply; at: number } };
/** 助手提议的一个动作，坐席点了确认以后。 */
export type Confirmed = 'saving' | 'saved' | { error: string };
/** confirmed 按 reply.proposals 的先后编号，没有点过的不在里面。 */
export type Asked = Said & { question: string; confirmed: Record<number, Confirmed | undefined> };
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
  /** 现在推荐的。登记谢绝营销以后要重新取。 */
  cards: Recommendations;
  /** 这一通里推荐过的，cards 换过以后，答复过哪个活动还说得出来。 */
  offered: RecommendedItem[];
  /** 各活动的话术。开场讲的是排第一的活动，记在它名下；什么都没有推荐的，记在空名下。 */
  scripts: Record<string, Said>;
  asked: Asked[];
  /** 各活动客户的答复，画面上显示的。点了就先显示，存不下来再退回 saved 里的。 */
  outcomes: Record<string, Outcome | undefined>;
  /** 服务已经记下的答复。登记不登记触达看它。 */
  saved: Record<string, Outcome | undefined>;
  /** 点过、还没有存下来的。记反馈的按活动放，别的按动作名放。reason 是空的还在存，写着原因的是存不下来。 */
  unsaved: Record<string, { attempt: Attempt; reason: string | null } | undefined>;
  /** 电话触达没有登记成的原因。 */
  untouched: string | null;
};

const PENDING: Said = { reply: null, error: null };
export const isPending = ({ reply, error }: Said) => reply === null && error === null;
const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** 排在后面的活动没有写成时，服务回的固定话术是说给坐席的，不能念。当成没有写成，照活动原文讲。 */
const scriptOf = (said: Said): Said => (said.reply !== null && said.reply.fixed !== null ? { reply: null, error: FIXED_REASONS[said.reply.fixed] } : said);

/** 一个活动没有记下来的答复，和原因。记下了、还在存的是空的。 */
export function lostIn({ unsaved }: Call, campaign: string): { outcome: string; reason: string } | null {
  const lost = unsaved[campaign];
  return lost?.reason ? { outcome: OUTCOMES[lost.attempt.params.outcome as Outcome], reason: lost.reason } : null;
}

const isHeard = (outcome: Outcome | undefined) => outcome !== undefined && outcome !== 'not_mentioned';

export function useCall(operator: Operator) {
  /** 打开页面以来的每一通，新的在前。 */
  const [calls, setCalls] = useState<Call[]>([]);
  /** 和 calls 一样。存完以后接着做什么，看的是那时候的样子，不是点的时候的。 */
  const latest = useRef(calls);
  /** 画面上是第几通。空的是在等来电。 */
  const [current, setCurrent] = useState<number | null>(null);
  /** 正在接的客户号。 */
  const [connecting, setConnecting] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const count = useRef(0);
  /** 各通来电最后发出去的一句。 */
  const last = useRef(new Map<string, Promise<unknown>>());
  /** 各通来电最后一次提交。 */
  const saving = useRef(new Map<number, Promise<unknown>>());
  /** 登记过电话触达的，和正在登记的。 */
  const touched = useRef(new Set<number>());
  const call = calls.find((c) => c.no === current) ?? null;

  const show = (next: Call[]) => {
    latest.current = next;
    setCalls(next);
  };
  const update = (no: number, change: (c: Call) => Partial<Call>) => show(latest.current.map((c) => (c.no === no ? { ...c, ...change(c) } : c)));
  const callOf = (no: number) => latest.current.find((c) => c.no === no)!;

  /**
   * 提交一个动作。先显示出来再存，存不下来的留在 unsaved 里，返回原因。
   * 一通来电的提交一个一个地存：先点的先写，后点的才是最后的结果，挂断时也等得到前面的都存完。
   */
  function submit(no: number, attempt: Attempt): Promise<string | null> {
    const { action, params, from } = attempt;
    const { campaign, outcome } = params as { campaign?: string; outcome?: Outcome };
    const key = campaign ?? action;
    const settle = ({ asked }: Call, to: Confirmed) => ({ asked: asked.map((x) => (from && x.reply === from.reply ? { ...x, confirmed: { ...x.confirmed, [from.at]: to } } : x)) });
    const mark = (at: 'outcomes' | 'saved', c: Call, to: Outcome | undefined) => (campaign === undefined ? {} : { [at]: { ...c[at], [campaign]: to } });
    const wait = (c: Call, to: Call['unsaved'][string]) => ({ unsaved: { ...c.unsaved, [key]: to } });
    // 后来又点了一次的，画面上看那一次
    const isLatest = (c: Call) => c.unsaved[key]?.attempt === attempt;

    update(no, (c) => ({ ...settle(c, 'saving'), ...mark('outcomes', c, outcome), ...wait(c, { attempt, reason: null }) }));
    const done = (saving.current.get(no) ?? Promise.resolve()).then(() => send(no, attempt)).then(() => {
      update(no, (c) => ({ ...settle(c, 'saved'), ...mark('saved', c, outcome), ...(isLatest(c) && wait(c, undefined)) }));
      return null;
    }, (e: unknown) => {
      const reason = reasonOf(e);
      update(no, (c) => ({ ...settle(c, { error: reason }), ...(isLatest(c) && { ...mark('outcomes', c, c.saved[key]), ...wait(c, { attempt, reason }) }) }));
      return reason;
    });
    saving.current.set(no, done);
    return done;
  }

  async function send(no: number, { action, params, from }: Attempt): Promise<void> {
    const { session } = callOf(no);
    const sent = post(`/api/sessions/${session}/actions/${action}`, { params, reply_seq: from?.reply.seq });
    if (action !== 'opt_out') return void await sent;
    // 登记了谢绝营销，推荐要重新取。报错的也看一眼：可能写下了，只是没有收到回话
    const failed = await sent.then(() => null, (error: unknown) => ({ error }));
    const seen = await look(session).catch(() => null);
    if (failed && !seen?.[1].opted_out) throw failed.error;
    update(no, ({ customer, cards }) => (seen ? { cards: seen[0], customer: seen[1] }
      : { cards: { ...cards, items: [], suppressed: [] }, customer: { ...customer, opted_out: true } }));
  }

  /** 挂断以后登记电话触达：记下的答复里，有活动客户答复过才算，一通只登记一次。 */
  async function touch(no: number): Promise<void> {
    const { session, saved } = callOf(no);
    if (touched.current.has(no)) return;
    update(no, () => ({ untouched: null }));
    if (!Object.values(saved).some(isHeard)) return;
    touched.current.add(no);
    try {
      await post(`/api/sessions/${session}/actions/log_contact`, { params: {} });
    } catch (e) {
      if (e instanceof Refused && e.status === 409) return; // 上一次写下了，只是没有收到回话
      touched.current.delete(no);
      update(no, () => ({ untouched: reasonOf(e) }));
    }
  }

  const look = (session: string) => Promise.all([get<Recommendations>(`/api/sessions/${session}/recommendations`), get<Customer>(`/api/sessions/${session}/customer`)]);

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
      const { session_id: session } = await post<{ session_id: string }>('/api/sessions', { operator_id: operator.id, customer_id: customerId });
      const [cards, customer] = await look(session);
      const first = cards.items[0]?.campaign ?? '';
      show([{ no, customerId, session, since, until: null, customer, cards, offered: cards.items, scripts: { [first]: PENDING }, asked: [], outcomes: {}, saved: {}, unsaved: {}, untouched: null }, ...latest.current]);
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
    const waiting: Asked = { question, ...PENDING, confirmed: {} };
    update(no, ({ asked }) => ({ asked: [...asked.filter((x) => x.error === null), waiting] }));
    const said = await say(session, question);
    update(no, ({ asked }) => ({ asked: asked.map((x) => (x === waiting ? { ...waiting, ...said } : x)) }));
  }

  /** 提交一个动作。挂断以后才点的，触达也跟着看一遍；挂断以前点的，挂断时一起看。 */
  async function act(attempt: Attempt): Promise<string | null> {
    const { no, until } = call!;
    const reason = await submit(no, attempt);
    if (until !== null) await touch(no);
    return reason;
  }
  /** 坐席自己记一个结果。 */
  const record = (campaign: string, outcome: Outcome) => act({ action: 'log_feedback', params: { campaign, outcome } });
  /** 登记谢绝营销。没有登记成的返回原因。 */
  const optOut = (quote: string) => act({ action: 'opt_out', params: { quote } });
  /** 确认助手提议的一个动作，照提议的原样提交。 */
  function confirm(reply: Reply, at: number) {
    const { action, params } = reply.proposals[at]!;
    return act({ action, params, from: { reply, at } });
  }
  /** 没有存下来的一样，再存一次。 */
  const retry = (key: string) => act(call!.unsaved[key]!.attempt);
  const retouch = () => touch(call!.no);

  /**
   * 挂断。先等点过的都存完，存不下来的再存一次；还在推荐、没有记的记成未提及；最后登记触达。
   * 还有存不下来的就留在这一通，好补上。
   */
  async function hangUp() {
    const { no } = call!;
    update(no, () => ({ until: performance.now() }));
    await saving.current.get(no);
    await Promise.all(Object.values(callOf(no).unsaved).flatMap((u) => (u && u.reason !== null ? [submit(no, u.attempt)] : [])));
    const { cards, outcomes, unsaved } = callOf(no);
    await Promise.all(cards.items.filter(({ campaign }) => outcomes[campaign] === undefined && unsaved[campaign] === undefined)
      .map(({ campaign }) => submit(no, { action: 'log_feedback', params: { campaign, outcome: 'not_mentioned' } })));
    await touch(no);
    const { unsaved: left, untouched } = callOf(no);
    // 挂断得慢，坐席可能已经关掉这一页，接了下一通
    if (untouched === null && Object.values(left).every((u) => u === undefined)) setCurrent((shown) => (shown === no ? null : shown));
  }

  /** open 换到第几通，空的是回去等来电。 */
  return { call, ended: calls.filter((c) => c.until !== null), connecting, refused, answer, open: setCurrent, write, ask, confirm, record, optOut, retry, retouch, hangUp };
}
export type Desk = ReturnType<typeof useCall>;
