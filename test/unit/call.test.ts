// 谈话页怎么存：点了先显示，存不下来的要说，结束时补上，不能写错、写漏。服务是假的，记得写下过什么。
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { DueAppointment, DueSoon, FixedReason, FoundProducts, Needs, Proposal, RecommendedItem } from '../../src/api.ts';
import { answerIn, campaignsOn, canMiss, lostIn, mustRead, phaseOf, unregisteredIn, useCall, type Entry } from '../../web/src/call.ts';

/** 页面只用到 React 的这两样，照它们的约定做一份：再渲染一遍，看到的是最新的状态。 */
const react = vi.hoisted(() => ({ slots: [] as unknown[], at: 0 }));
vi.mock('react', () => ({
  useState: (initial: unknown) => {
    const i = react.at++;
    if (!(i in react.slots)) react.slots[i] = initial;
    return [react.slots[i], (next: unknown) => { react.slots[i] = typeof next === 'function' ? next(react.slots[i]) : next; }];
  },
  useRef: (current: unknown) => (react.slots[react.at++] ??= { current }),
}));
const page = () => {
  react.at = 0;
  return useCall({ id: '1001', name: '林一' });
};

/** 客户经理说这几句话时，助手提议的。 */
const PROPOSED = vi.hoisted((): Record<string, Proposal> => ({
  记一下: { action: 'log_feedback', label: '记反馈', params: { campaign: 'A', outcome: 'accepted', note: '想先看看' }, fields: [] },
  约一下: { action: 'schedule_contact', label: '约下次联系', params: { date: '2027-01-05', campaign: 'A', reason: '到期再谈' }, fields: [] },
  他想买: { action: 'log_inquiry', label: '记咨询', params: { product: '稳健理财 90 天', answer: 'wanted' }, fields: [] },
}));
/** 一样都没有填。 */
const EMPTY = { amount: null, available_in: null, needed_in: null, fluctuation: null };
/** 客户经理说这句话时，助手照它找产品。 */
const ASSISTANT_NEEDS = vi.hoisted(() => ({ amount: 130_000, available_in: '26d', needed_in: '6m' }));

/**
 * trouble 是接下来几次提交会怎样，写完了就都正常。down 连不上，lost 写下了但回话丢了。gate 是先不回话，等它。refusal 是建不了会话的原因。
 * searched 是照什么找过产品，needs 是服务记着的三样需要，lostSearches 是接下来几次找不成。messages 是收到过的话。
 * listed 是 A 的名单，appointments 和 soon 是首页上约好的、钱快到期的。
 */
const service = vi.hoisted(() => ({
  written: [] as string[], opened: [] as unknown[], trouble: [] as ('down' | 'lost' | 'ok')[], gate: Promise.resolve(), refusal: null as string | null, campaigns: ['A', 'B'], fixed: null as FixedReason | null,
  searched: [] as Partial<Needs>[], needs: {} as Partial<Needs>, lostSearches: 0, searchGate: Promise.resolve(), messageGate: Promise.resolve(), messages: [] as (string | undefined)[],
  listed: [] as string[], appointments: [] as DueAppointment[], soon: [] as DueSoon[],
}));
vi.mock('../../web/src/http.ts', async (original) => {
  const { Refused } = await original<typeof import('../../web/src/http.ts')>();
  const LOST = '连不上服务';
  const optedOut = () => service.written.some((w) => w.includes('谢绝营销'));
  const said = (params: Record<string, unknown>) => Object.values(params).join(' ');
  const found = (needs: Partial<Needs>): FoundProducts => ({
    as_of: '2026-12-28', needs: { amount: null, available_in: null, needed_in: null, fluctuation: null, ...needs, available_on: '2026-12-28', needed_by: null }, unfit: [], relax: [],
    products: [{ name: '稳健理财 90 天', class: '理财产品', risk_level: 2, term_days: 90, min_amount: 10_000, ends_on: '2027-03-28', disclosure: '理财非存款。', campaigns: [{ campaign: 'A', label: 'A', benefit: '认购费五折', disclosure: null, valid_to: '2027-03-31' }] }],
  });
  return {
    Refused,
    get: async (path: string) => (path.endsWith('/customer') ? { opted_out: optedOut() }
      : path === '/api/operators/1001/home' ? { appointments: service.appointments, due_soon: { total: service.soon.length, customers: service.soon } }
      : path === '/api/operators/1001/campaigns/A/customers' ? { campaign: 'A', order: null, customers: service.listed.map((customer_id) => ({ customer_id })) }
      : { items: optedOut() ? [] : service.campaigns.map((campaign, i) => ({ campaign, label: campaign, rank: i + 1 })), suppressed: [] }),
    post: async (path: string, body: { text?: string; params: Record<string, unknown> }) => {
      if (path === '/api/sessions') {
        if (service.refusal !== null) throw new Refused(409, service.refusal);
        return { session_id: `第${service.opened.push(body)}次` };
      }
      const [, , , session, what, action] = path.split('/');
      if (what === 'products') {
        service.searched.push(body as Partial<Needs>);
        await service.searchGate;
        if (service.lostSearches-- > 0) throw new Refused(null, LOST);
        if (Object.keys(body).length > 0) service.needs = body as Partial<Needs>; // 空的是照记着的再找一遍
        return found(service.needs);
      }
      if (what === 'messages') {
        service.messages.push(body.text);
        await service.messageGate;
        const looks = body.text === '找一下';
        if (looks) service.needs = ASSISTANT_NEEDS;
        return { seq: 1, text: '您好', fixed: service.fixed, tools: looks ? [{ name: 'find_products', args: {}, result: found(ASSISTANT_NEEDS) }] : [], proposals: Object.entries(PROPOSED).filter(([question]) => question === body.text).map(([, p]) => p), ms: 1 };
      }
      const how = service.trouble.shift() ?? 'ok';
      await service.gate;
      if (how === 'down') throw new Refused(null, LOST);
      const wrote = `${{ log_feedback: '', schedule_contact: '约 ', log_contact: '接通 ', opt_out: '谢绝营销 ', log_inquiry: `咨询 ${service.needs.amount ?? ''}|` }[action!]!}${said(body.params)}`;
      const once = { log_contact: '接通', opt_out: '谢绝营销' }[action!];
      if (once !== undefined && service.written.some((w) => w.startsWith(`${session} ${once}`))) throw new Refused(409, `已经登记过${once}`);
      service.written.push(`${session} ${wrote}`);
      if (how === 'lost') throw new Refused(null, LOST);
      return { action_id: service.written.length };
    },
  };
});

const due = (kind: DueAppointment['kind'], customer_id = '71'): DueAppointment => ({ customer_id, date: '2026-12-26', days_over: 2, time: null, reason: '到期再谈', campaign: null, kind, age: 72, demand: 0, maturing: null });
const soon = (customer_id: string): DueSoon => ({ customer_id, age: 55, maturing: { name: '整存整取一年', amount: 33_000, due_in: 14 }, campaign: 'B', campaigns: 2 });
const LIST: Entry = { from: 'list', campaign: 'A' };
const WROTE = (...what: string[]) => what.map((w) => `第1次 ${w}`);
/** 从现在起服务先不回话，返回的函数让它接着回。 */
const hold = (gate: 'gate' | 'searchGate' | 'messageGate' = 'gate') => {
  const { promise, resolve } = Promise.withResolvers<void>();
  service[gate] = promise;
  return resolve;
};
const begin = (entry: Entry) => page().start('71', entry);
/** 从名单开始，已经接通了。 */
const talk = async (entry: Entry = LIST) => {
  await begin(entry);
  page().connect();
};
/** 接着可以联系的几位。 */
const ahead = () => page().ahead.map(({ who }) => who.customer_id);
/** 正在找的都找完了。 */
const found = () => vi.waitFor(() => expect(page().call!.search!.progress).toBe('found'));

beforeEach(() => {
  react.slots.length = 0;
  Object.assign(service, {
    written: [], opened: [], trouble: [], gate: Promise.resolve(), refusal: null, campaigns: ['A', 'B'], fixed: null,
    searched: [], needs: {}, lostSearches: 0, searchGate: Promise.resolve(), messageGate: Promise.resolve(), messages: [], listed: [], appointments: [], soon: [],
  });
  vi.stubGlobal('location', { hash: '#/A' });
});

describe('开始', () => {
  test('名单来的带着活动，约好的看当初怎么约的，输入客户号的是客户来问', async () => {
    for (const entry of [LIST, { from: 'appointment', due: due('outreach') }, { from: 'appointment', due: due('inquiry') }, { from: 'typed' }] satisfies Entry[]) await begin(entry);
    const who = { operator_id: '1001', customer_id: '71' };
    expect(service.opened).toEqual([{ ...who, kind: 'outreach', campaign: 'A' }, { ...who, kind: 'outreach' }, { ...who, kind: 'inquiry' }, { ...who, kind: 'inquiry' }]);
  });
  test('客户来问的没有开场，进来就找一遍产品；主动联系的不找', async () => {
    await begin({ from: 'typed' });
    await found();
    expect(service).toMatchObject({ messages: [], searched: [{}] });
    await begin(LIST);
    expect(page().call!.search).toBeNull();
    expect(service).toMatchObject({ messages: [undefined], searched: [{}] });
  });
  test('被拦下的说原因，留在原来的地方', async () => {
    service.refusal = '约好了 1 月 5 日再联系';
    expect(await begin(LIST)).toBe('约好了 1 月 5 日再联系');
    expect(page()).toMatchObject({ call: null, connecting: null });
    service.refusal = null;
    expect(await begin(LIST)).toBeNull();
    expect(page().call?.customerId).toBe('71');
  });
  test('固定话术：开场整段照样给，后面的活动写不成的只说原因，那段话不是念给客户的', async () => {
    service.fixed = 'check_failed';
    await begin(LIST);
    await vi.waitFor(() => expect(page().call!.scripts.A).toMatchObject({ reply: { text: '您好', fixed: 'check_failed' }, error: null }));
    await page().write(page().call!.cards.items[1]!);
    expect(page().call!.scripts.B).toEqual({ reply: null, error: '模型写了两稿，都没有通过出口检查' });
  });
});

describe('准备', () => {
  test('主动联系的先准备，接通了才计时；客户来问的一开始就在谈', async () => {
    await begin(LIST);
    expect(phaseOf(page().call!)).toBe('ready');
    page().connect();
    expect(phaseOf(page().call!)).toBe('talking');
    const { since } = page().call!;
    page().connect();
    expect(page().call!.since).toBe(since);
    await begin({ from: 'typed' });
    expect(phaseOf(page().call!)).toBe('talking');
  });
  test('不打就离开，当作没有这一次', async () => {
    await begin(LIST);
    page().quit();
    expect(page()).toMatchObject({ call: null, talked: [], atRisk: false });
    expect(service.written).toEqual([]);
  });
  test('接通以后不能这样离开', async () => {
    await talk();
    page().quit();
    expect(phaseOf(page().call!)).toBe('talking');
  });
  test('准备的时候就记下客户说的话，是忘了点接通', async () => {
    await begin(LIST);
    await page().record('A', { outcome: 'declined' });
    expect(phaseOf(page().call!)).toBe('talking');
    await page().end();
    expect(service.written).toEqual(WROTE('A declined', 'B not_mentioned', '接通 true'));
  });
});

describe('没接通', () => {
  test('当场登记，活动都不记，没有下一位就回到来的地方，不算谈过', async () => {
    await begin(LIST);
    await page().miss();
    expect(service.written).toEqual(WROTE('接通 false'));
    expect(page()).toMatchObject({ call: null, talked: [] });
  });
  test('登记好了接着准备下一位', async () => {
    service.listed = ['70', '71', '72'];
    await begin(LIST);
    await vi.waitFor(() => expect(ahead()).toEqual(['72', '70']));
    await page().miss();
    expect(page()).toMatchObject({ call: { customerId: '72', until: null }, talked: [] });
    expect(phaseOf(page().call!)).toBe('ready');
    expect(service.written).toEqual(WROTE('接通 false'));
  });
  test('下一位是客户来问时约的，没有准备这一步，先回到来的地方', async () => {
    vi.stubGlobal('location', { hash: '#/' });
    Object.assign(service, { appointments: [due('outreach'), due('inquiry', '72')] });
    await begin({ from: 'appointment', due: due('outreach') });
    await vi.waitFor(() => expect(ahead()).toEqual(['72']));
    await page().miss();
    expect(page()).toMatchObject({ call: null, atRisk: false });
  });
  test('下一位谈不了，回到来的地方', async () => {
    service.listed = ['71', '72'];
    await begin(LIST);
    await vi.waitFor(() => expect(ahead()).toEqual(['72']));
    service.refusal = '约好了 1 月 5 日再联系';
    await page().miss();
    expect(page()).toMatchObject({ call: null, talked: [], atRisk: false });
  });
  test('连点两下只登记一次', async () => {
    await begin(LIST);
    const release = hold();
    const missing = [page().miss(), page().miss()];
    release();
    await Promise.all(missing);
    expect(service.written).toEqual(WROTE('接通 false'));
  });
  test('没有登记成的留在准备，写明原因，补上就接着走', async () => {
    await begin(LIST);
    service.trouble = ['down'];
    await page().miss();
    expect(phaseOf(page().call!)).toBe('ready');
    expect(unregisteredIn(page().call!)).toEqual([{ key: 'log_contact', what: '没接通', reason: '连不上服务' }]);
    expect(page().atRisk).toBe(true);
    await page().retry('log_contact');
    expect(service.written).toEqual(WROTE('接通 false'));
    expect(page()).toMatchObject({ call: null, talked: [], atRisk: false });
  });
  test('没有登记成，再打一次通了，照接通的谈', async () => {
    await begin(LIST);
    service.trouble = ['down'];
    await page().miss();
    page().connect();
    expect(unregisteredIn(page().call!)).toEqual([]);
    await page().end();
    expect(service.written).toEqual(WROTE('A not_mentioned', 'B not_mentioned', '接通 true'));
  });
  test('没有登记成就离开的，留在谈过的里，还能补', async () => {
    await begin(LIST);
    service.trouble = ['down'];
    await page().miss();
    page().quit();
    expect(page()).toMatchObject({ call: null, talked: [{ no: 1 }], atRisk: true });
    page().open(1);
    await page().retry('log_contact');
    expect(service.written).toEqual(WROTE('接通 false'));
    expect(page()).toMatchObject({ talked: [], atRisk: false });
  });
  test('接通了的，不能再说没接通', async () => {
    await begin(LIST);
    expect(canMiss(page().call!)).toBe(true);
    page().connect();
    expect(canMiss(page().call!)).toBe(false);
    await page().miss();
    expect(service.written).toEqual([]);
  });
  test('客户来问的没有这一项', async () => {
    await begin({ from: 'typed' });
    expect(canMiss(page().call!)).toBe(false);
    await begin({ from: 'appointment', due: due('inquiry') });
    expect(canMiss(page().call!)).toBe(false);
  });
});

describe('下一位', () => {
  test('从名单来的，接着这一位往下排，到底了再从头，谈过的不再列', async () => {
    service.listed = ['70', '71', '72', '73'];
    await talk();
    await vi.waitFor(() => expect(ahead()).toEqual(['72', '73', '70']));
    await page().end();
    await page().start('72', LIST);
    await vi.waitFor(() => expect(ahead()).toEqual(['73', '70']));
  });
  test('从首页来的，约好的在前，钱快到期的在后', async () => {
    vi.stubGlobal('location', { hash: '#/' });
    Object.assign(service, { appointments: [due('outreach'), due('inquiry', '72')], soon: [soon('73')] });
    await begin({ from: 'appointment', due: due('outreach') });
    await vi.waitFor(() => expect(ahead()).toEqual(['72', '73']));
  });
  test('取不到的不列，不挡着谈', async () => {
    vi.stubGlobal('location', { hash: '#/' });
    service.appointments = null as never;
    await talk();
    await page().end();
    expect(ahead()).toEqual([]);
  });
});

describe('结束', () => {
  test('没有记的记成未提及，登记一次接通，停在这一次', async () => {
    await talk();
    await page().record('A', { outcome: 'accepted' });
    await page().end();
    expect(service.written).toEqual(WROTE('A accepted', 'B not_mentioned', '接通 true'));
    expect(page()).toMatchObject({ call: { no: 1 }, talked: [{ no: 1 }], atRisk: false });
    expect(phaseOf(page().call!)).toBe('ended');
  });
  test('记成未提及的，是没有谈到，不是客户的答复', async () => {
    await talk();
    await page().record('A', { outcome: 'accepted' });
    await page().end();
    expect(answerIn(page().call!, 'A')).toEqual({ outcome: 'accepted' });
    expect(answerIn(page().call!, 'B')).toBeUndefined();
  });
  test('结束以后还能改答复', async () => {
    await talk();
    await page().end();
    await page().record('B', { outcome: 'declined' });
    expect(service.written.at(-1)).toBe('第1次 B declined');
    expect(answerIn(page().call!, 'B')).toEqual({ outcome: 'declined' });
  });
  test('一个活动都没有答复，也登记接通', async () => {
    await talk();
    await page().end();
    expect(service.written).toEqual(WROTE('A not_mentioned', 'B not_mentioned', '接通 true'));
  });
  test('只谈约好的事，一个活动都没有，也能结束', async () => {
    service.campaigns = [];
    await talk({ from: 'appointment', due: due('outreach') });
    await page().end();
    expect(service.written).toEqual(WROTE('接通 true'));
    expect(phaseOf(page().call!)).toBe('ended');
  });
  test('连点两下，什么都不会写两遍', async () => {
    await talk();
    const release = hold();
    const ending = [page().end(), page().end()];
    release();
    await Promise.all(ending);
    expect(service.written).toEqual(WROTE('A not_mentioned', 'B not_mentioned', '接通 true'));
  });
  test('客户来问的存得慢，不会关掉正在谈的下一位', async () => {
    await begin({ from: 'typed' });
    const release = hold();
    void page().inquire('稳健理财 90 天', 'wanted');
    const ending = page().end();
    page().open(null);
    await begin(LIST);
    release();
    await ending;
    expect(page().call?.no).toBe(2);
  });
  test('接通写下了、回话丢了，再登记一次就好，不会一直说没有登记', async () => {
    service.campaigns = [];
    await talk();
    service.trouble = ['lost'];
    await page().end();
    expect(unregisteredIn(page().call!)).toEqual([{ key: 'log_contact', what: '接通', reason: '连不上服务' }]);
    await page().retry('log_contact');
    expect(unregisteredIn(page().call!)).toEqual([]);
    expect(service.written).toEqual(WROTE('接通 true'));
  });
});

describe('离开这一页会不会丢东西', () => {
  test('在谈的会，准备的、都登记好了的不会', async () => {
    expect(page().atRisk).toBe(false);
    await begin(LIST);
    expect(page().atRisk).toBe(false);
    page().connect();
    expect(page().atRisk).toBe(true);
    await page().end();
    expect(page().atRisk).toBe(false);
  });
  test('结束了还在存的会，先回去了也一样', async () => {
    service.campaigns = [];
    await talk();
    const release = hold();
    const ending = page().end();
    page().open(null);
    await vi.waitFor(() => expect(page().talked[0]?.contact?.progress).toBe('saving'));
    expect(page().atRisk).toBe(true);
    release();
    await ending;
    expect(page().atRisk).toBe(false);
  });
  test('没有登记成的会，和下一位谈完了也还会，补上才不会', async () => {
    service.campaigns = [];
    await talk();
    service.trouble = ['down'];
    await page().end();
    await talk();
    await page().end();
    expect(page()).toMatchObject({ call: { no: 2 }, atRisk: true });
    page().open(1);
    await page().retry('log_contact');
    expect(page().atRisk).toBe(false);
  });
});

describe('答复', () => {
  beforeEach(() => talk());

  test('撤销记成未提及，画面上当作没有答复，结束时不再记一遍', async () => {
    await page().record('A', { outcome: 'declined', reason: 'elsewhere' });
    await page().record('A', { outcome: 'not_mentioned' });
    expect(answerIn(page().call!, 'A')).toBeUndefined();
    await page().end();
    expect(service.written).toEqual(WROTE('A declined elsewhere', 'A not_mentioned', 'B not_mentioned', '接通 true'));
  });
  test('有必须照念的话，念过了才能采纳；没有的不用念，客户来问的不在这里管', async () => {
    const [A, B] = page().call!.offered as [RecommendedItem, RecommendedItem];
    const call = { ...page().call!, offered: [{ ...A, disclosure: '投资须谨慎。' }, { ...B, disclosure: null }] };
    expect([mustRead(call, 'A'), mustRead(call, 'B')]).toEqual([true, false]);
    page().markRead('A');
    expect(mustRead({ ...call, read: page().call!.read }, 'A')).toBe(false);
    await begin({ from: 'typed' });
    expect(mustRead({ ...page().call!, offered: call.offered }, 'A')).toBe(false);
  });
  test('撤销没有存下来，先前的答复还在', async () => {
    await page().record('A', { outcome: 'declined' });
    service.trouble = ['down'];
    await page().record('A', { outcome: 'not_mentioned' });
    expect(answerIn(page().call!, 'A')).toEqual({ outcome: 'declined' });
    expect(lostIn(page().call!, 'A')?.reason).toBe('连不上服务');
  });
  test('婉拒马上记下，再选原因就带着原因再记一次', async () => {
    await page().record('A', { outcome: 'declined' });
    await page().record('A', { outcome: 'declined', reason: 'elsewhere' });
    expect(service.written).toEqual(WROTE('A declined', 'A declined elsewhere'));
    expect(page().call!.answers.A).toEqual({ outcome: 'declined', reason: 'elsewhere' });
  });
  test('原因没有存下来，婉拒还在', async () => {
    await page().record('A', { outcome: 'declined' });
    service.trouble = ['down'];
    await page().record('A', { outcome: 'declined', reason: 'elsewhere' });
    expect(page().call!.answers.A?.reason).toBeUndefined();
    expect(page().call!.answers.A?.outcome).toBe('declined');
    expect(lostIn(page().call!, 'A')).toEqual({ answer: '婉拒（已经在别的银行办了）', reason: '连不上服务' });
  });
  test('没有存下来的，结束时照原来点的再存一次，不记成未提及', async () => {
    service.trouble = ['down'];
    await page().record('A', { outcome: 'accepted' });
    expect(page().call!.answers.A).toBeUndefined();
    await page().end();
    expect(service.written).toEqual(WROTE('A accepted', 'B not_mentioned', '接通 true'));
    expect(answerIn(page().call!, 'A')).toEqual({ outcome: 'accepted' });
  });
  test('还没存完就结束，存不下来又补不上的，留在这一次', async () => {
    const release = hold();
    service.trouble = ['down', 'down'];
    const saving = page().record('A', { outcome: 'accepted' });
    const ending = page().end();
    release();
    await Promise.all([saving, ending]);
    expect(service.written).toEqual(WROTE('B not_mentioned', '接通 true'));
    expect(page().call).toMatchObject({ no: 1, unsaved: { A: { reason: '连不上服务' } } });
    await page().retry('A');
    expect(service.written).toEqual(WROTE('B not_mentioned', '接通 true', 'A accepted'));
    expect(page().call!.unsaved.A).toBeUndefined();
  });
  test('连着两次都没有存下来，退回没有记过的样子，不会一直显示还在存', async () => {
    const release = hold();
    service.trouble = ['down', 'down'];
    const saving = [page().record('A', { outcome: 'accepted' }), page().record('A', { outcome: 'declined' })];
    expect(page().call!.answers.A?.outcome).toBe('declined');
    release();
    await Promise.all(saving);
    expect(page().call!.answers.A).toBeUndefined();
    expect(page().call!.unsaved.A).toMatchObject({ reason: '连不上服务' });
  });
  test('接连点两次，最后记下的是后点的', async () => {
    const release = hold();
    const saving = [page().record('A', { outcome: 'accepted' }), page().record('A', { outcome: 'declined' })];
    release();
    await Promise.all(saving);
    expect(service.written).toEqual(WROTE('A accepted', 'A declined'));
    expect(page().call!.answers.A?.outcome).toBe('declined');
  });
});

describe('约时间', () => {
  beforeEach(() => talk());
  const booking = { date: '2027-01-05', time: '15:30', reason: '到期再谈' };

  test('写了活动的，也是对它的答复，结束时不再记成未提及', async () => {
    await page().book(booking, 'A');
    expect(page().call).toMatchObject({ answers: { A: { outcome: 'callback' } }, booked: { ...booking, campaign: 'A' } });
    await page().end();
    expect(service.written).toEqual(WROTE('约 2027-01-05 15:30 A 到期再谈', 'B not_mentioned', '接通 true'));
  });
  test('没有写活动的，不算哪个活动的答复。没有约几点的，不提交时间', async () => {
    await page().book({ ...booking, time: '' }, undefined);
    expect(page().call).toMatchObject({ answers: {}, booked: { date: '2027-01-05', time: '' } });
    expect(service.written).toEqual(WROTE('约 2027-01-05 到期再谈'));
  });
  test('没有约成的说原因，活动的答复退回去；结束时补上', async () => {
    service.trouble = ['down'];
    expect(await page().book(booking, 'A')).toBe('连不上服务');
    expect(page().call).toMatchObject({ answers: {}, booked: null });
    expect(lostIn(page().call!, 'A')).toEqual({ answer: '改天再聊', reason: '连不上服务' });
    await page().end();
    expect(service.written).toEqual(WROTE('约 2027-01-05 15:30 A 到期再谈', 'B not_mentioned', '接通 true'));
  });
  test('先前没有约成，后来约好了，结束时不拿先前的盖掉它', async () => {
    service.trouble = ['down'];
    await page().book({ ...booking, date: '2026-12-29' }, undefined);
    await page().book(booking, 'A');
    await page().end();
    expect(service.written).toEqual(WROTE('约 2027-01-05 15:30 A 到期再谈', 'B not_mentioned', '接通 true'));
  });
});

describe('谢绝营销', () => {
  beforeEach(() => talk());

  test('写下了、回话丢了，页面也不再推荐', async () => {
    service.trouble = ['lost'];
    expect(await page().optOut('别再打了')).toBeNull();
    expect(page().call).toMatchObject({ customer: { opted_out: true }, cards: { items: [] } });
  });
  test('没有登记成，结束时再登记一次，还不成就留在这一次', async () => {
    service.trouble = ['down', 'down'];
    expect(await page().optOut('别再打了')).toBe('连不上服务');
    await page().end();
    expect(unregisteredIn(page().call!)).toEqual([{ key: 'opt_out', what: '谢绝营销', reason: '连不上服务' }]);
    await page().retry('opt_out');
    expect(service.written).toContain('第1次 谢绝营销 别再打了');
    expect(unregisteredIn(page().call!)).toEqual([]);
  });
});

describe('助手提议的', () => {
  beforeEach(() => talk());

  test('约时间确认以后，那个活动的答复跟着变', async () => {
    await page().ask('约一下');
    await page().confirm(page().call!.asked[0]!.reply!, 0);
    expect(page().call).toMatchObject({ answers: { A: { outcome: 'callback' } }, booked: { date: '2027-01-05', time: '', campaign: 'A' }, asked: [{ confirmed: { 0: 'saved' } }] });
  });
  test('确认了却没有存下来，结束时补上，提议的卡片也变成已确认', async () => {
    await page().ask('记一下');
    service.trouble = ['down'];
    await page().confirm(page().call!.asked[0]!.reply!, 0);
    expect(page().call).toMatchObject({ answers: {}, asked: [{ confirmed: { 0: { error: '连不上服务' } } }] });
    await page().end();
    expect(service.written).toEqual(WROTE('A accepted 想先看看', 'B not_mentioned', '接通 true'));
    expect(page().call).toMatchObject({ answers: { A: { outcome: 'accepted' } }, asked: [{ confirmed: { 0: 'saved' } }] });
  });
});

describe('客户来问：三样需要', () => {
  beforeEach(async () => {
    await begin({ from: 'typed' });
    await found();
    service.searched = [];
  });

  test('改一样就重新找，四样都写上，没有填的和清掉的写 null', async () => {
    await page().fill({ amount: 130_000, available_in: '26d' });
    await page().fill({ needed_in: '6m' });
    await page().fill({ amount: 100_000 }); // 改了金额，到手的日子还在
    await page().fill({ available_in: null });
    expect(service.searched).toEqual([
      { ...EMPTY, amount: 130_000, available_in: '26d' }, { ...EMPTY, amount: 130_000, available_in: '26d', needed_in: '6m' }, { ...EMPTY, amount: 100_000, available_in: '26d', needed_in: '6m' }, { ...EMPTY, amount: 100_000, needed_in: '6m' },
    ]);
    expect(page().call!.search).toMatchObject({ needs: { amount: 100_000, available_in: null, needed_in: '6m', fluctuation: null }, found: { needs: { amount: 100_000 } }, progress: 'found' });
  });
  test('全部清掉，服务记着的也清掉', async () => {
    await page().fill({ amount: 130_000, needed_in: '6m' });
    await page().fill({ amount: null });
    await page().fill({ needed_in: null });
    expect(service.needs).toEqual(EMPTY);
    expect(page().call!.search).toMatchObject({ needs: EMPTY, found: { needs: EMPTY }, progress: 'found' });
  });
  test('连着改，画面和服务最后都是后改的那一份，中间的不问', async () => {
    const release = hold('searchGate');
    const filling = [page().fill({ amount: 1 }), page().fill({ amount: 13 }), page().fill({ amount: 130_000 })];
    expect(page().call!.search).toMatchObject({ needs: { amount: 130_000 }, progress: 'finding' });
    release();
    await Promise.all(filling);
    expect(service.searched).toEqual([{ ...EMPTY, amount: 1 }, { ...EMPTY, amount: 130_000 }]);
    expect(service.needs).toEqual({ ...EMPTY, amount: 130_000 });
    expect(page().call!.search).toMatchObject({ found: { needs: { amount: 130_000 } }, progress: 'found' });
  });
  test('没有找成的写明原因，再找一次就好', async () => {
    service.lostSearches = 1;
    await page().fill({ fluctuation: 'small' });
    expect(page().call!.search).toMatchObject({ needs: { fluctuation: 'small' }, progress: { error: '连不上服务' } });
    await page().refind();
    expect(page().call!.search).toMatchObject({ found: { needs: { fluctuation: 'small' } }, progress: 'found' });
  });
  test('助手找过的，页面上的需要和产品换成它的', async () => {
    await page().fill({ fluctuation: 'none' });
    await page().ask('找一下');
    expect(page().call!.search).toMatchObject({ needs: { ...ASSISTANT_NEEDS, fluctuation: null }, found: { needs: ASSISTANT_NEEDS }, progress: 'found' });
  });
  test('问了助手以后又在页面上改过的，以页面为准，服务记着的也是页面上的', async () => {
    const release = hold('messageGate');
    const asking = page().ask('找一下');
    await page().fill({ amount: 50_000 });
    release();
    await asking;
    await found();
    expect(page().call!.search).toMatchObject({ needs: { amount: 50_000, available_in: null }, found: { needs: { amount: 50_000 } } });
    expect(service.needs).toEqual({ ...EMPTY, amount: 50_000 });
  });
  test('刚改过就记答复，等服务收到再记，记下的是改过的需要', async () => {
    const release = hold('searchGate');
    void page().fill({ amount: 130_000 });
    const saving = page().inquire('稳健理财 90 天', 'wanted');
    release();
    await saving;
    expect(service.written).toEqual(WROTE('咨询 130000|稳健理财 90 天 wanted'));
  });
});

describe('客户来问：记咨询和结束', () => {
  beforeEach(async () => {
    await begin({ from: 'typed' });
    await found();
  });
  const booking = { date: '2027-01-05', time: '15:30', reason: '到期再谈' };

  test('什么都没有说的不记，也不登记接通，直接回去', async () => {
    await page().end();
    expect(service.written).toEqual([]);
    expect(page()).toMatchObject({ call: null, talked: [{ no: 1 }] });
  });
  test('产品和活动各记各的，没有答复的活动不记成未提及', async () => {
    await page().inquire('稳健理财 90 天', 'thinking');
    await page().inquire('稳健理财 90 天', 'wanted');
    await page().record('A', { outcome: 'accepted' });
    expect(page().call).toMatchObject({ inquiries: { '稳健理财 90 天': 'wanted' }, answers: { A: { outcome: 'accepted' } } });
    await page().end();
    expect(service.written).toEqual(WROTE('咨询 |稳健理财 90 天 thinking', '咨询 |稳健理财 90 天 wanted', 'A accepted'));
    expect(page().call).toBeNull();
  });
  test('约了时间、没有记过咨询的，结束时补一条约时间', async () => {
    await page().book(booking, undefined);
    await page().end();
    expect(service.written).toEqual(WROTE('约 2027-01-05 15:30 到期再谈', '咨询 |callback'));
    expect(page().call).toBeNull();
  });
  test('约了时间、也记过咨询的，不再补', async () => {
    await page().book(booking, 'A');
    await page().inquire('稳健理财 90 天', 'thinking');
    await page().end();
    expect(service.written).toEqual(WROTE('约 2027-01-05 15:30 A 到期再谈', '咨询 |稳健理财 90 天 thinking'));
  });
  test('刚约好还没有存完就结束，只补一条，存完就回去', async () => {
    const release = hold();
    const doing = [page().book(booking, undefined), page().end()];
    release();
    await Promise.all(doing);
    expect(service.written).toEqual(WROTE('约 2027-01-05 15:30 到期再谈', '咨询 |callback'));
    expect(page().call).toBeNull();
  });
  test('结束时没有约成的，后来补上了，咨询也跟着补', async () => {
    service.trouble = ['down', 'down'];
    await page().book(booking, undefined);
    await page().end();
    expect(service.written).toEqual([]);
    expect(unregisteredIn(page().call!)).toEqual([{ key: 'schedule_contact', what: '下次联系', reason: '连不上服务' }]);
    await page().retry('schedule_contact');
    expect(service.written).toEqual(WROTE('约 2027-01-05 15:30 到期再谈', '咨询 |callback'));
  });
  test('没有存下来的退回去，写明原因；结束时照原来点的再存一次', async () => {
    service.trouble = ['down'];
    expect(await page().inquire('稳健理财 90 天', 'wanted')).toBe('连不上服务');
    expect(page().call!.inquiries['稳健理财 90 天']).toBeUndefined();
    expect(lostIn(page().call!, '稳健理财 90 天')).toEqual({ answer: '想买', reason: '连不上服务' });
    await page().end();
    expect(service.written).toEqual(WROTE('咨询 |稳健理财 90 天 wanted'));
    expect(page().call).toBeNull();
  });
  test('改主意没有存下来的，退回先前记下的', async () => {
    await page().inquire('稳健理财 90 天', 'thinking');
    service.trouble = ['down'];
    await page().inquire('稳健理财 90 天', 'wanted');
    expect(page().call!.inquiries['稳健理财 90 天']).toBe('thinking');
  });
  test('补不上的留在这一次，产品和活动都写出来，约时间不拿来顶替', async () => {
    await page().book(booking, undefined);
    service.trouble = Array(4).fill('down');
    await page().inquire('稳健理财 90 天', 'wanted');
    await page().record('A', { outcome: 'declined' });
    await page().end();
    expect(unregisteredIn(page().call!)).toEqual([{ key: '稳健理财 90 天', what: '稳健理财 90 天“想买”', reason: '连不上服务' }, { key: 'A', what: 'A“婉拒”', reason: '连不上服务' }]);
    await page().retry('稳健理财 90 天');
    await page().retry('A');
    expect(unregisteredIn(page().call!)).toEqual([]);
    expect(service.written).toEqual(WROTE('约 2027-01-05 15:30 到期再谈', '咨询 |稳健理财 90 天 wanted', 'A declined'));
  });
  test('助手提议的确认以后，那一款产品的记号跟着变', async () => {
    await page().ask('他想买');
    await page().confirm(page().call!.asked[0]!.reply!, 0);
    expect(page().call).toMatchObject({ inquiries: { '稳健理财 90 天': 'wanted' }, asked: [{ confirmed: { 0: 'saved' } }] });
  });
  test('中途登记谢绝营销，产品还在，上面的活动去掉', async () => {
    const [product] = page().call!.search!.found!.products;
    expect(campaignsOn(page().call!, product!)).toHaveLength(1);
    await page().optOut('别再推销了');
    expect(page().call).toMatchObject({ customer: { opted_out: true }, cards: { items: [] }, search: { progress: 'found', found: { products: [{ name: '稳健理财 90 天' }] } } });
    expect(campaignsOn(page().call!, product!)).toEqual([]);
  });
});
