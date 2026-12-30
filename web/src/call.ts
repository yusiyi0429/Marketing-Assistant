// 一次谈话的状态：开始、话术、追问、提交动作、没接通、结束。谈话里页面和服务说话只在这里。
import { useRef, useState } from 'react';
import { DECLINE_REASONS, FIXED_REASONS, OUTCOMES, type Customer, type DeclineReason, type DueAppointment, type Operator, type Outcome, type Proposal, type RecommendedItem, type Recommendations, type Reply } from '../../src/api.ts';
import { get, post, Refused } from './http.ts';

/** 助手写的一段话。两样都是空的，是还在等。 */
export type Said = { reply: Reply | null; error: string | null };
type Params = Proposal['params'];
/** 客户经理点过的一次提交。from 是助手在哪条回复里提议的第几个，自己点的没有。 */
type Attempt = { action: string; params: Params; from?: { reply: Reply; at: number } };
/** 一次提交到了哪一步。 */
export type Progress = 'saving' | 'saved' | { error: string };
/** confirmed 按 reply.proposals 的先后编号，没有点过的不在里面。 */
export type Asked = Said & { question: string; confirmed: Record<number, Progress | undefined> };
/** 客户对一个活动的答复。婉拒时可以有原因。 */
export type Answer = { outcome: Outcome; reason?: DeclineReason | undefined };
/** 约下次联系时填的。 */
export type Booking = { date: string; time: string; reason: string };
/** 从哪里开始谈的：活动的名单，约好的日子，输入的客户号。 */
export type Entry = { from: 'list'; campaign: string } | { from: 'appointment'; due: DueAppointment } | { from: 'typed' };
export type Call = {
  /** 第几次谈话。晚到的结果凭它找回自己那一次。 */
  no: number;
  customerId: string;
  entry: Entry;
  session: string;
  /** 开始的时刻，performance.now()。 */
  since: number;
  /** 结束的时刻。 */
  until: number | null;
  customer: Customer;
  /** 现在推荐的。登记谢绝营销以后要重新取。 */
  cards: Recommendations;
  /** 这一次推荐过的，cards 换过以后，答复过哪个活动还说得出来。 */
  offered: RecommendedItem[];
  /** 各活动的话术。开场讲的是排第一的活动，记在它名下；什么都没有推荐的，记在空名下。 */
  scripts: Record<string, Said>;
  asked: Asked[];
  /** 各活动客户的答复，画面上显示的。点了就先显示，存不下来再退回 saved 里的。 */
  answers: Record<string, Answer | undefined>;
  /** 服务已经记下的答复。 */
  saved: Record<string, Answer | undefined>;
  /** 已经写下的下次联系。一位客户只有一个，后约的盖掉先约的。campaign 是约好谈的活动。 */
  booked: Booking & { campaign: string | undefined } | null;
  /** 点过、还没有存下来的。答复按活动放，别的按动作名放。reason 是空的还在存，写着原因的是存不下来。 */
  unsaved: Record<string, { attempt: Attempt; reason: string | null } | undefined>;
  /** 登记接通没有。没接通的当场登记，接通的结束时登记，输入客户号的不登记。 */
  contact: { connected: boolean; progress: Progress } | null;
};

const bookingOf = ({ date, time, reason, campaign }: Params): Call['booked'] => ({ date: date as string, time: (time ?? '') as string, reason: reason as string, campaign: (campaign || undefined) as string | undefined });

const PENDING: Said = { reply: null, error: null };
export const isPending = ({ reply, error }: Said) => reply === null && error === null;
const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** 排在后面的活动没有写成时，服务回的固定话术是说给客户经理的，不能念。当成没有写成，照活动原文讲。 */
const scriptOf = (said: Said): Said => (said.reply !== null && said.reply.fixed !== null ? { reply: null, error: FIXED_REASONS[said.reply.fixed] } : said);

/** 是主动联系，不是客户来问。约好的看当初从哪种情况约的。 */
const isOutreach = (entry: Entry) => entry.from === 'list' || (entry.from === 'appointment' && entry.due.kind === 'outreach');

/** 这次提交把活动的答复记成什么。约时间选了活动的，也是对它的一次答复；不关活动的是空的。 */
const answerIn = ({ action, params }: Attempt): Answer | undefined => (!params.campaign ? undefined
  : action === 'schedule_contact' ? { outcome: 'callback' }
    : { outcome: params.outcome as Outcome, reason: params.decline_reason ? params.decline_reason as DeclineReason : undefined });

/** 一个活动没有记下来的答复，和原因。记下了、还在存的是空的。 */
export function lostIn({ unsaved }: Call, campaign: string): { answer: string; reason: string } | null {
  const lost = unsaved[campaign];
  if (!lost?.reason) return null;
  const { outcome, reason } = answerIn(lost.attempt)!;
  return { answer: `${OUTCOMES[outcome]}${reason ? `（${DECLINE_REASONS[reason]}）` : ''}`, reason: lost.reason };
}

const errorIn = (contact: Call['contact']) => (typeof contact?.progress === 'object' ? contact.progress.error : null);
/** 不算在哪个活动名下、没有登记成的，各写明是什么和为什么。 */
export const unregisteredIn = ({ unsaved, contact }: Call): { key: string; what: string; reason: string }[] => [
  { key: 'opt_out', what: '谢绝营销', reason: unsaved.opt_out?.reason ?? null },
  { key: 'schedule_contact', what: '下次联系', reason: unsaved.schedule_contact?.reason ?? null },
  { key: 'log_contact', what: contact?.connected ? '接通' : '没接通', reason: errorIn(contact) },
].flatMap(({ reason, ...rest }) => (reason === null ? [] : [{ ...rest, reason }]));

const isSettled = ({ unsaved, contact }: Call) => Object.values(unsaved).every((u) => u === undefined) && errorIn(contact) === null;
/** 还能说没接通：主动联系，还没有结束，也没有记过客户说的任何话。 */
export const canMiss = ({ entry, until, answers, unsaved, booked, customer }: Call) => isOutreach(entry) && until === null && booked === null && !customer.opted_out
  && [answers, unsaved].every((marks) => Object.values(marks).every((m) => m === undefined));
/** 谈完了的。没接通又登记好了的没有谈，不算。 */
const isTalked = ({ until, contact }: Call) => until !== null && !(contact?.connected === false && contact.progress === 'saved');

export function useCall(operator: Operator) {
  /** 打开页面以来的每一次谈话，新的在前。 */
  const [calls, setCalls] = useState<Call[]>([]);
  /** 和 calls 一样。存完以后接着做什么，看的是那时候的样子，不是点的时候的。 */
  const latest = useRef(calls);
  /** 画面上是第几次。空的是没有在谈。 */
  const [current, setCurrent] = useState<number | null>(null);
  /** 正在打开的客户号。 */
  const [connecting, setConnecting] = useState<string | null>(null);
  const count = useRef(0);
  /** 各次谈话最后发出去的一句。 */
  const last = useRef(new Map<string, Promise<unknown>>());
  /** 各次谈话最后一次提交。 */
  const saving = useRef(new Map<number, Promise<unknown>>());
  const call = calls.find((c) => c.no === current) ?? null;

  const show = (next: Call[]) => {
    latest.current = next;
    setCalls(next);
  };
  const update = (no: number, change: (c: Call) => Partial<Call>) => show(latest.current.map((c) => (c.no === no ? { ...c, ...change(c) } : c)));
  const callOf = (no: number) => latest.current.find((c) => c.no === no)!;

  /**
   * 提交一个动作。先显示出来再存，存不下来的留在 unsaved 里，返回原因。
   * 一次谈话的提交一个一个地存：先点的先写，后点的才是最后的结果，结束时也等得到前面的都存完。
   */
  function submit(no: number, attempt: Attempt): Promise<string | null> {
    const { action, params, from } = attempt;
    const answer = answerIn(attempt);
    const key = answer ? params.campaign as string : action;
    const settle = ({ asked }: Call, to: Progress) => ({ asked: asked.map((x) => (from && x.reply === from.reply ? { ...x, confirmed: { ...x.confirmed, [from.at]: to } } : x)) });
    const mark = (at: 'answers' | 'saved', c: Call, to: Answer | undefined) => (answer ? { [at]: { ...c[at], [key]: to } } : {});
    const wait = (c: Call, to: Call['unsaved'][string]) => ({ unsaved: { ...c.unsaved, [key]: to } });
    // 后来又点了一次的，画面上看那一次
    const isLatest = (c: Call) => c.unsaved[key]?.attempt === attempt;

    update(no, (c) => ({ ...settle(c, 'saving'), ...mark('answers', c, answer), ...wait(c, { attempt, reason: null }) }));
    const done = (saving.current.get(no) ?? Promise.resolve()).then(() => send(no, attempt)).then(() => {
      update(no, (c) => ({ ...settle(c, 'saved'), ...mark('saved', c, answer), ...(isLatest(c) && wait(c, undefined)) }));
      if (action === 'schedule_contact') update(no, ({ unsaved }) => ({ booked: bookingOf(params), ...(unsaved.schedule_contact?.reason && { unsaved: { ...unsaved, schedule_contact: undefined } }) })); // 先前没有约成的不用再补，补了会盖掉这一次
      return null;
    }, (e: unknown) => {
      const reason = reasonOf(e);
      update(no, (c) => ({ ...settle(c, { error: reason }), ...(isLatest(c) && { ...mark('answers', c, c.saved[key]), ...wait(c, { attempt, reason }) }) }));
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

  /** 登记接通没有。一次谈话只登记一次，登记过的、正在登记的不再登记。 */
  async function reach(no: number, connected: boolean): Promise<void> {
    const { session, contact } = callOf(no);
    if (typeof contact?.progress === 'string') return;
    const mark = (progress: Progress) => update(no, () => ({ contact: { connected, progress } }));
    mark('saving');
    await post(`/api/sessions/${session}/actions/log_contact`, { params: { connected } }).then(() => mark('saved'),
      (e: unknown) => mark(e instanceof Refused && e.status === 409 ? 'saved' : { error: reasonOf(e) })); // 409 是上一次写下了，只是没有收到回话
  }

  const look = (session: string) => Promise.all([get<Recommendations>(`/api/sessions/${session}/recommendations`), get<Customer>(`/api/sessions/${session}/customer`)]);

  /** 不写 text 是要开场话术。同一次谈话服务一次只答一句，后面的排着队，客户经理不用等。 */
  function say(session: string, text?: string): Promise<Said> {
    const said = (last.current.get(session) ?? Promise.resolve()).then(() => post<Reply>(`/api/sessions/${session}/messages`, { text }))
      .then((reply) => ({ reply, error: null }), (e: unknown) => ({ reply: null, error: reasonOf(e) }));
    last.current.set(session, said);
    return said;
  }

  /** 开始和一位客户谈。谈不了的返回原因，在哪里点的就写在哪里。 */
  async function start(customerId: string, entry: Entry): Promise<string | null> {
    if (connecting !== null) return null;
    const no = ++count.current;
    const since = performance.now();
    setConnecting(customerId);
    try {
      const { session_id: session } = await post<{ session_id: string }>('/api/sessions', {
        operator_id: operator.id, customer_id: customerId, ...(isOutreach(entry) && { kind: 'outreach' }), ...(entry.from === 'list' && { campaign: entry.campaign }),
      });
      const [cards, customer] = await look(session);
      const first = cards.items[0]?.campaign ?? '';
      show([{ no, customerId, entry, session, since, until: null, customer, cards, offered: cards.items, scripts: { [first]: PENDING }, asked: [], answers: {}, saved: {}, booked: null, unsaved: {}, contact: null }, ...latest.current]);
      setCurrent(no);
      void say(session).then((said) => update(no, ({ scripts }) => ({ scripts: { ...scripts, [first]: said } })));
      return null;
    } catch (e) {
      return reasonOf(e);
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

  /** 客户经理追问。上一次没有答上来的不留。 */
  async function ask(question: string) {
    const { no, session } = call!;
    const waiting: Asked = { question, ...PENDING, confirmed: {} };
    update(no, ({ asked }) => ({ asked: [...asked.filter((x) => x.error === null), waiting] }));
    const said = await say(session, question);
    update(no, ({ asked }) => ({ asked: asked.map((x) => (x === waiting ? { ...waiting, ...said } : x)) }));
  }

  const act = (attempt: Attempt) => submit(call!.no, attempt);
  /** 自己记一个答复。 */
  const record = (campaign: string, { outcome, reason }: Answer) =>
    act({ action: 'log_feedback', params: { campaign, outcome, ...(reason && { decline_reason: reason }) } });
  /** 约下次联系。写了活动的，也是对它的一次答复。没有写成的返回原因。 */
  const book = ({ date, time, reason }: Booking, campaign: string | undefined) =>
    act({ action: 'schedule_contact', params: { date, ...(time && { time }), ...(campaign && { campaign }), reason } });
  /** 登记谢绝营销。没有登记成的返回原因。 */
  const optOut = (quote: string) => act({ action: 'opt_out', params: { quote } });
  /** 确认助手提议的一个动作，照提议的原样提交。 */
  function confirm(reply: Reply, at: number) {
    const { action, params } = reply.proposals[at]!;
    return act({ action, params, from: { reply, at } });
  }
  /** 没有存下来的一样，再存一次。 */
  const retry = (key: string) => (key === 'log_contact' ? reach(call!.no, call!.contact!.connected) : act(call!.unsaved[key]!.attempt));

  /** 都存好了的就回到来的地方。还有存不下来的留在这一次，好补上。存得慢，客户经理可能已经关掉这一页，在和下一位谈了。 */
  const leave = (no: number) => { if (isSettled(callOf(no))) setCurrent((shown) => (shown === no ? null : shown)); };

  /** 没接通：当场登记，活动都不记。 */
  async function miss() {
    const { no } = call!;
    if (!canMiss(callOf(no))) return;
    update(no, () => ({ until: performance.now() }));
    await reach(no, false);
    leave(no);
  }

  /** 结束。先等点过的都存完，存不下来的再存一次；还在推荐、没有记的记成未提及；主动联系的最后登记接通。 */
  async function end() {
    const { no } = call!;
    if (callOf(no).until !== null) return;
    update(no, () => ({ until: performance.now() }));
    await saving.current.get(no);
    await Promise.all(Object.values(callOf(no).unsaved).flatMap((u) => (u && u.reason !== null ? [submit(no, u.attempt)] : [])));
    const { entry, cards, answers, unsaved } = callOf(no);
    await Promise.all(cards.items.filter(({ campaign }) => answers[campaign] === undefined && unsaved[campaign] === undefined)
      .map(({ campaign }) => submit(no, { action: 'log_feedback', params: { campaign, outcome: 'not_mentioned' } })));
    if (isOutreach(entry)) await reach(no, true);
    leave(no);
  }

  /** talked 是谈过的，新的在前。open 换到第几次，空的是回到来的地方。 */
  return { call, talked: calls.filter(isTalked), connecting, start, open: setCurrent, write, ask, confirm, record, book, optOut, retry, miss, end };
}
export type Desk = ReturnType<typeof useCall>;
