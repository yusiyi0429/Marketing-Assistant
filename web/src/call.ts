// 一次谈话的状态：准备、接通、话术、三样需要和产品、追问、提交动作、没接通、结束、下一位。谈话里页面和服务说话只在这里。
import { useRef, useState } from 'react';
import {
  DECLINE_REASONS, FIXED_REASONS, INQUIRY_ANSWERS, OUTCOMES,
  type CallList, type Customer, type DeclineReason, type DueAppointment, type FitProduct, type FoundProducts, type Home, type InquiryAnswer, type Needs, type Operator, type Outcome, type Proposal, type RecommendedItem, type Recommendations, type Reply,
} from '../../src/api.ts';
import { aheadOf, entryOf, type Upcoming } from './ahead.ts';
import { get, post, Refused } from './http.ts';
import { campaignAt } from './places.ts';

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
/** 客户说过的话在画面上的记号：各活动的答复，各款产品想不想买。没有说是哪一款的咨询，记在空名下。 */
type Marks = { answers: Record<string, Answer | undefined>; inquiries: Record<string, InquiryAnswer | undefined> };
/** 一次提交改的是哪一个记号，改成什么。 */
type Mark = { on: 'answers'; key: string; to: Answer } | { on: 'inquiries'; key: string; to: InquiryAnswer };
/** 客户来问时的三样需要，和照它找到的产品。 */
export type Search = {
  /** 页面上现在填着的。改了先显示，再去找。 */
  needs: Needs;
  /** 在页面上改过几次。助手也能改，靠它看出谁是后改的。 */
  edits: number;
  /** 最近一次找到的。还在找的时候是上一次的。 */
  found: FoundProducts | null;
  progress: 'finding' | 'found' | { error: string };
};
/** 约下次联系时填的。 */
export type Booking = { date: string; time: string; reason: string };
/** 从哪里开始谈的：活动的名单，约好的日子，输入的客户号。 */
export type Entry = { from: 'list'; campaign: string } | { from: 'appointment'; due: DueAppointment } | { from: 'typed' };
export type Call = Marks & {
  /** 第几次谈话。晚到的结果凭它找回自己那一次。 */
  no: number;
  customerId: string;
  entry: Entry;
  session: string;
  /** 接通的时刻，performance.now()。主动联系的没有接通以前是空的，客户来问的一开始就有。 */
  since: number | null;
  /** 结束的时刻。 */
  until: number | null;
  customer: Customer;
  /** 现在推荐的。登记谢绝营销以后要重新取。 */
  cards: Recommendations;
  /** 这一次推荐过的，cards 换过以后，答复过哪个活动还说得出来。 */
  offered: RecommendedItem[];
  /** 各活动的话术。开场讲的是排第一的活动，记在它名下；什么都没有推荐的，记在空名下。客户来问的没有话术。 */
  scripts: Record<string, Said>;
  /** 主动联系的是空的。 */
  search: Search | null;
  asked: Asked[];
  /** 服务已经记下的。画面上的点了就先显示，存不下来再退回这里的。 */
  saved: Marks;
  /** 已经写下的下次联系。一位客户只有一个，后约的盖掉先约的。campaign 是约好谈的活动。 */
  booked: Booking & { campaign: string | undefined } | null;
  /** 必须照念的话念过了的，按活动或者产品的名字放。只在画面上用，不存。 */
  read: Record<string, true | undefined>;
  /** 点过、还没有存下来的。答复按活动或者产品放，别的按动作名放。reason 是空的还在存，写着原因的是存不下来。 */
  unsaved: Record<string, { attempt: Attempt; reason: string | null } | undefined>;
  /** 登记接通没有。没接通的当场登记，接通的结束时登记，客户来问的不登记。 */
  contact: { connected: boolean; progress: Progress } | null;
  /** 接着可以联系的，没有取到的是空的。客户来问的不取。 */
  ahead: Upcoming[];
};

/** 谈到哪一步：ready 在准备，还没有接通；talking 在谈；ended 结束了。 */
export type Phase = 'ready' | 'talking' | 'ended';
export const phaseOf = ({ since, until }: Call): Phase => (until !== null ? 'ended' : since === null ? 'ready' : 'talking');
/** 客户的答复在页面上的叫法。库里的“约时间”这里叫“改天再聊”。 */
export const CHOICES: Record<Outcome, string> = { ...OUTCOMES, callback: '改天再聊' };
/** 客户对一个活动怎么说的。没有谈到的、撤销了的，记的是未提及，不算答复。 */
export function answerIn({ answers }: Call, campaign: string): { outcome: Exclude<Outcome, 'not_mentioned'>; reason?: DeclineReason | undefined } | undefined {
  const { outcome = 'not_mentioned', reason } = answers[campaign] ?? {};
  return outcome === 'not_mentioned' ? undefined : { outcome, reason };
}
/** 主动联系时，这个活动有必须照念的话，还没有念过：采纳记不了。 */
export const mustRead = ({ search, offered, read }: Call, campaign: string): boolean => search === null && !read[campaign] && offered.some((i) => i.campaign === campaign && i.disclosure !== null);

const bookingOf = ({ date, time, reason, campaign }: Params): Call['booked'] => ({ date: date as string, time: (time ?? '') as string, reason: reason as string, campaign: (campaign || undefined) as string | undefined });

const PENDING: Said = { reply: null, error: null };
export const isPending = ({ reply, error }: Said) => reply === null && error === null;
const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** 排在后面的活动没有写成时，服务回的固定话术是说给客户经理的，不能念。当成没有写成，照活动原文讲。 */
const scriptOf = (said: Said): Said => (said.reply !== null && said.reply.fixed !== null ? { reply: null, error: FIXED_REASONS[said.reply.fixed] } : said);

/** 主动联系，还是客户来问。约好的看当初从哪种情况约的。 */
export const kindOf = (entry: Entry): DueAppointment['kind'] => (entry.from === 'list' ? 'outreach' : entry.from === 'typed' ? 'inquiry' : entry.due.kind);

/** 这次提交改哪个记号。约时间选了活动的，也是对它的一次答复；不关活动的、谢绝营销没有。 */
function markIn({ action, params }: Attempt): Mark | null {
  if (action === 'log_inquiry') return { on: 'inquiries', key: (params.product ?? '') as string, to: params.answer as InquiryAnswer };
  if (!params.campaign) return null;
  return { on: 'answers', key: params.campaign as string, to: action === 'schedule_contact' ? { outcome: 'callback' }
    : { outcome: params.outcome as Outcome, reason: params.decline_reason ? params.decline_reason as DeclineReason : undefined } };
}

/** 一个活动或者一款产品没有记下来的答复，和原因。记下了、还在存的是空的。 */
export function lostIn({ unsaved }: Call, key: string): { answer: string; reason: string } | null {
  const lost = unsaved[key];
  if (!lost?.reason) return null;
  const mark = markIn(lost.attempt)!;
  if (mark.on === 'inquiries') return { answer: INQUIRY_ANSWERS[mark.to], reason: lost.reason };
  const { outcome, reason } = mark.to;
  return { answer: `${CHOICES[outcome]}${reason ? `（${DECLINE_REASONS[reason]}）` : ''}`, reason: lost.reason };
}

/** 这款产品上还能讲的活动。谢绝营销的一个都不讲，中途登记的也马上去掉。 */
export const campaignsOn = ({ customer }: Call, { campaigns }: FitProduct): FitProduct['campaigns'] => (customer.opted_out ? [] : campaigns);

const errorIn = (contact: Call['contact']) => (typeof contact?.progress === 'object' ? contact.progress.error : null);
/** 不算在哪个活动名下、没有登记成的，各写明是什么和为什么。客户来问的把产品和活动的答复也写上：改了需要，那一款可能已经不在画面上了。 */
export const unregisteredIn = (call: Call): { key: string; what: string; reason: string }[] => [
  { key: 'opt_out', what: '谢绝营销', reason: call.unsaved.opt_out?.reason ?? null },
  { key: 'schedule_contact', what: '下次联系', reason: call.unsaved.schedule_contact?.reason ?? null },
  { key: 'log_inquiry', what: '咨询', reason: call.unsaved.log_inquiry?.reason ?? null },
  { key: 'log_contact', what: call.contact?.connected ? '接通' : '没接通', reason: errorIn(call.contact) },
  ...(call.search === null ? [] : Object.entries(call.unsaved).flatMap(([key, lost]) => {
    const subject = lost && markIn(lost.attempt)?.key;
    return subject ? [{ key, what: `${call.offered.find((c) => c.campaign === subject)?.label ?? subject}“${lostIn(call, key)?.answer}”`, reason: lost.reason }] : [];
  })),
].flatMap(({ reason, ...rest }) => (reason === null ? [] : [{ ...rest, reason }]));

const isSettled = ({ unsaved, contact }: Call) => Object.values(unsaved).every((u) => u === undefined) && errorIn(contact) === null;
/** 离开这一页就丢了的：还在谈，还在存，或者没有登记成。 */
const isAtRisk = (call: Call) => phaseOf(call) === 'talking' || call.contact?.progress === 'saving' || !isSettled(call);
/** 还能说没接通：在准备，也没有正在登记。 */
export const canMiss = (call: Call) => phaseOf(call) === 'ready' && typeof call.contact?.progress !== 'string';
/** 谈完了的。没接通又登记好了的没有谈，不算。 */
const isTalked = ({ until, contact }: Call) => until !== null && !(contact?.connected === false && contact.progress === 'saved');

const NOTHING: Needs = { amount: null, available_in: null, needed_in: null, fluctuation: null };
/** 这一轮助手找过产品的，最后一次找到的。 */
const foundBy = (reply: Reply): FoundProducts | undefined => reply.tools.flatMap((use) => (use.name === 'find_products' ? [use.result] : [])).at(-1);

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
  /** 正在找产品的各次谈话。 */
  const finding = useRef(new Map<number, Promise<void>>());
  const call = calls.find((c) => c.no === current) ?? null;

  const show = (next: Call[]) => {
    latest.current = next;
    setCalls(next);
  };
  const update = (no: number, change: (c: Call) => Partial<Call>) => show(latest.current.map((c) => (c.no === no ? { ...c, ...change(c) } : c)));
  const callOf = (no: number) => latest.current.find((c) => c.no === no)!;
  /** 准备的时候接通了。先前登记没接通没有成的，不用再补。 */
  const connected = (c: Call): Partial<Call> => (phaseOf(c) === 'ready' ? { since: performance.now(), contact: null } : {});
  /** 接着可以联系的，去掉打开页面以来谈过的。 */
  const aheadIn = ({ ahead }: Call) => ahead.filter(({ who }) => latest.current.every((c) => c.customerId !== who.customer_id));

  /**
   * 提交一个动作。先显示出来再存，存不下来的留在 unsaved 里，返回原因。
   * 一次谈话的提交一个一个地存：先点的先写，后点的才是最后的结果，结束时也等得到前面的都存完。
   */
  function submit(no: number, attempt: Attempt): Promise<string | null> {
    const { action, params, from } = attempt;
    const mark = markIn(attempt);
    const key = mark?.key || action;
    const settle = ({ asked }: Call, to: Progress) => ({ asked: asked.map((x) => (from && x.reply === from.reply ? { ...x, confirmed: { ...x.confirmed, [from.at]: to } } : x)) });
    const put = (marks: Marks, to: Mark['to'] | undefined) => (mark ? { [mark.on]: { ...marks[mark.on], [mark.key]: to } } : {});
    const wait = (c: Call, to: Call['unsaved'][string]) => ({ unsaved: { ...c.unsaved, [key]: to } });
    // 后来又点了一次的，画面上看那一次
    const isLatest = (c: Call) => c.unsaved[key]?.attempt === attempt;

    // 记得下客户说的话，就是接通了
    update(no, (c) => ({ ...connected(c), ...settle(c, 'saving'), ...put(c, mark?.to), ...wait(c, { attempt, reason: null }) }));
    const done = (saving.current.get(no) ?? Promise.resolve()).then(() => send(no, attempt)).then(() => {
      update(no, (c) => ({ ...settle(c, 'saved'), saved: { ...c.saved, ...put(c.saved, mark?.to) }, ...(isLatest(c) && wait(c, undefined)) }));
      if (action === 'schedule_contact') update(no, ({ unsaved }) => ({ booked: bookingOf(params), ...(unsaved.schedule_contact?.reason && { unsaved: { ...unsaved, schedule_contact: undefined } }) })); // 先前没有约成的不用再补，补了会盖掉这一次
      return null;
    }, (e: unknown) => {
      const reason = reasonOf(e);
      update(no, (c) => ({ ...settle(c, { error: reason }), ...(isLatest(c) && { ...(mark && put(c, c.saved[mark.on][mark.key])), ...wait(c, { attempt, reason }) }) }));
      return reason;
    });
    saving.current.set(no, done);
    return done;
  }

  async function send(no: number, { action, params, from }: Attempt): Promise<void> {
    const { session } = callOf(no);
    if (action === 'log_inquiry') await finding.current.get(no); // 三样需要是服务从会话里取的，刚改过的先等它收到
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

  const searchOf = (no: number) => callOf(no).search!;
  const search = (no: number, change: Partial<Search>) => update(no, () => ({ search: { ...searchOf(no), ...change } }));

  /**
   * 照页面上现在填的找产品。一次只问一句，等回话的时候又改过的，这一份不要，接着问最后改成的那一份：
   * 一起发出去的话，晚到的旧结果会盖掉新的，服务记着的也说不准是哪一份。
   */
  function find(no: number): Promise<void> {
    const asking = finding.current.get(no);
    if (asking) return asking;
    const run = async () => {
      for (;;) {
        const { needs, edits, found } = searchOf(no);
        // 空的请求体是照服务记着的再找一遍，只有刚进来时这样问。以后四样都写上，清掉的写 null，不然全清掉就成了没有清
        const answer = await post<FoundProducts>(`/api/sessions/${callOf(no).session}/products`, edits === 0 && found === null ? {} : needs)
          .then((found): Partial<Search> => ({ found, progress: 'found' }), (e: unknown) => ({ progress: { error: reasonOf(e) } }));
        if (searchOf(no).needs === needs) return search(no, answer);
      }
    };
    const done = run().finally(() => finding.current.delete(no));
    finding.current.set(no, done);
    return done;
  }
  /** 换成另一份需要，重新找。 */
  const seek = (no: number, needs: Needs) => {
    search(no, { needs, progress: 'finding' });
    return find(no);
  };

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
        operator_id: operator.id, customer_id: customerId, kind: kindOf(entry), ...(entry.from === 'list' && { campaign: entry.campaign }),
      });
      const [cards, customer] = await look(session);
      const first = cards.items[0]?.campaign ?? '';
      const asks = kindOf(entry) === 'inquiry';
      show([{
        no, customerId, entry, session, since: asks ? since : null, until: null, customer, cards, offered: cards.items, scripts: asks ? {} : { [first]: PENDING }, search: asks ? { needs: NOTHING, edits: 0, found: null, progress: 'finding' } : null,
        asked: [], answers: {}, inquiries: {}, saved: { answers: {}, inquiries: {} }, booked: null, read: {}, unsaved: {}, contact: null, ahead: [],
      }, ...latest.current]);
      setCurrent(no);
      if (asks) void find(no);
      else {
        void say(session).then((said) => update(no, ({ scripts }) => ({ scripts: { ...scripts, [first]: said } })));
        void lookAhead(no, customerId).catch(() => {}); // 取不到的不挡着谈，只是不写下一位
      }
      return null;
    } catch (e) {
      return reasonOf(e);
    } finally {
      setConnecting(null);
    }
  }

  /** 谈完接着联系谁，看现在在哪一页。 */
  async function lookAhead(no: number, customerId: string) {
    const campaign = campaignAt(location.hash);
    const ahead = aheadOf(await get<Home | CallList>(`/api/operators/${operator.id}/${campaign === null ? 'home' : `campaigns/${campaign}/customers`}`), customerId);
    update(no, () => ({ ahead }));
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

  /** 在页面上改三样需要，改了就重新找。 */
  function fill(part: Partial<Needs>) {
    const { needs, edits } = searchOf(call!.no);
    search(call!.no, { edits: edits + 1 });
    return seek(call!.no, { ...needs, ...part });
  }
  /** 没有找成的，再找一次。 */
  const refind = () => seek(call!.no, searchOf(call!.no).needs);

  /** 客户经理追问。上一次没有答上来的不留。助手找过产品的，页面上的需要和产品换成它的；问了以后又在页面上改过的，以页面为准。 */
  async function ask(question: string) {
    const { no, session } = call!;
    const before = callOf(no).search?.edits;
    const waiting: Asked = { question, ...PENDING, confirmed: {} };
    update(no, ({ asked }) => ({ asked: [...asked.filter((x) => x.error === null), waiting] }));
    const said = await say(session, question);
    update(no, ({ asked }) => ({ asked: asked.map((x) => (x === waiting ? { ...waiting, ...said } : x)) }));
    const found = said.reply && foundBy(said.reply);
    if (!found || before === undefined) return;
    const { needs, edits } = searchOf(no);
    if (edits !== before) return void seek(no, { ...needs }); // 服务记着的可能是助手后填的，再说一遍
    const { amount, available_in, needed_in, fluctuation } = found.needs;
    search(no, { needs: { amount, available_in, needed_in, fluctuation }, found, progress: 'found' });
  }

  /** 结束以后再补的、再改的，也看一眼要不要补记咨询。 */
  async function act(attempt: Attempt): Promise<string | null> {
    const { no } = call!;
    const refused = await submit(no, attempt);
    if (callOf(no).until !== null) await noteCallback(no);
    return refused;
  }
  /** 自己记一个答复。 */
  const record = (campaign: string, { outcome, reason }: Answer) =>
    act({ action: 'log_feedback', params: { campaign, outcome, ...(reason && { decline_reason: reason }) } });
  /** 记客户想不想买一款产品。改了主意就再记一次。 */
  const inquire = (product: string, answer: InquiryAnswer) => act({ action: 'log_inquiry', params: { product, answer } });
  /** 必须照念的话，念过了。 */
  const markRead = (key: string) => update(call!.no, ({ read }) => ({ read: { ...read, [key]: true } }));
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
  const retry = (key: string) => (key !== 'log_contact' ? act(call!.unsaved[key]!.attempt) : phaseOf(call!) === 'ready' ? miss() : reach(call!.no, call!.contact!.connected));

  /** 都存好了的就回到来的地方。还有存不下来的留在这一次，好补上。存得慢，客户经理可能已经关掉这一页，在和下一位谈了。 */
  const leave = (no: number) => { if (isSettled(callOf(no))) setCurrent((shown) => (shown === no ? null : shown)); };

  /** 接通了，从这时计时。 */
  const connect = () => { if (canMiss(callOf(call!.no))) update(call!.no, connected); };

  /** 准备好了又不打。当作没有这一次；点过没接通的留着，没有登记成的还能补。 */
  function quit() {
    const { no } = call!;
    if (phaseOf(callOf(no)) !== 'ready') return;
    if (callOf(no).contact === null) show(latest.current.filter((c) => c.no !== no));
    else update(no, () => ({ until: performance.now() }));
    setCurrent(null);
  }

  /** 没接通：当场登记，活动都不记。登记好了接着准备下一位，没有下一位、下一位谈不了的，回到来的地方。客户来问时约的没有准备这一步，也先回去，不替客户经理开始谈。 */
  async function miss() {
    const { no } = call!;
    if (!canMiss(callOf(no))) return;
    await reach(no, false);
    const { until, contact } = callOf(no);
    if (until !== null || errorIn(contact) !== null) return; // 等的时候已经离开了，或者没有登记成
    const [next] = aheadIn(callOf(no));
    const refused = next && kindOf(entryOf(next)) === 'outreach' ? await start(next.who.customer_id, entryOf(next)) : undefined;
    update(no, () => ({ until: performance.now() }));
    if (refused !== null) leave(no);
  }

  /** 客户来问的，约了时间、又没有记过咨询的，补记一条约时间。记过还没有存下来的，等它补上。 */
  async function noteCallback(no: number): Promise<void> {
    const { search: asks, booked, inquiries, unsaved } = callOf(no);
    const noted = Object.values(inquiries).some((i) => i !== undefined) || Object.values(unsaved).some((u) => u?.attempt.action === 'log_inquiry');
    if (asks !== null && booked !== null && !noted) await submit(no, { action: 'log_inquiry', params: { answer: 'callback' } });
  }

  /**
   * 结束。先等点过的都存完，存不下来的再存一次。主动联系的，还在推荐、没有记的记成未提及，最后登记接通，停在这一次；
   * 客户来问的没有说的不记，也不登记接通，回到来的地方。
   */
  async function end() {
    const { no } = call!;
    if (phaseOf(callOf(no)) !== 'talking') return;
    update(no, () => ({ until: performance.now() }));
    await saving.current.get(no);
    await Promise.all(Object.values(callOf(no).unsaved).flatMap((u) => (u && u.reason !== null ? [submit(no, u.attempt)] : [])));
    const { search: asks, cards, answers, unsaved } = callOf(no);
    if (asks === null) {
      await Promise.all(cards.items.filter(({ campaign }) => answers[campaign] === undefined && unsaved[campaign] === undefined)
        .map(({ campaign }) => submit(no, { action: 'log_feedback', params: { campaign, outcome: 'not_mentioned' } })));
      await reach(no, true);
    } else await noteCallback(no);
    await saving.current.get(no); // 等的时候又点过的、正在补记的，也等它存完
    if (asks !== null) leave(no);
  }

  /** talked 是谈过的，新的在前。atRisk 看的是每一次，没有登记成的也能先回去。ahead 是接着可以联系的。open 换到第几次，空的是回到来的地方。 */
  return { call, talked: calls.filter(isTalked), atRisk: calls.some(isAtRisk), ahead: call === null ? [] : aheadIn(call), connecting, start, connect, quit, open: setCurrent, write, fill, refind, ask, confirm, record, inquire, markRead, book, optOut, retry, miss, end };
}
export type Desk = ReturnType<typeof useCall>;
