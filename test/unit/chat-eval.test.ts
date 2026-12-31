// 对话回归的判分：四类出口检查认不出来的毛病、一条回复的各项检查、用例本身写得对不对、报告里的合计。
import { describe, expect, test } from 'vitest';
import { AS_OF, CASES, type Turn } from '../../evals/chat-cases.ts';
import { misplacedNumbers, unfounded, unknownHanNumbers } from '../../evals/chat-detect.ts';
import { callsIn, grade, termsOf, type Check, type Played } from '../../evals/chat-grade.ts';
import { compileActions } from '../../src/actions/compile.ts';
import { casesOf, delaysOf, judgeChat, type ChatRun, type Recorded } from '../../evals/chat-report.ts';
import { arabic, namesOf, segmentsSaid, toCustomer } from '../../src/agents/exit-check.ts';
import type { Condition, Needs, Proposal, Reply, ToolUse } from '../../src/api.ts';
import { compare, find, type Product } from '../../src/inquiry/fit.ts';
import { goldenCustomers } from '../../src/synth/golden.ts';
import { PRODUCTS } from '../../src/synth/products.ts';
import { definitionsFor } from '../../src/tools/tools.ts';
import { choicesIn, readSemantics, readTree } from '../fixtures.ts';

const semantics = readSemantics();
const names = namesOf(semantics, choicesIn(semantics).products);
const terms = termsOf(semantics, names);
const campaign = (name: string) => semantics.campaigns.find((c) => c.name === name)!;

const met = (text: string, shown: string): Condition => ({ id: 'R-1.1', layer: 'eligibility', text, status: 'met', shown, source: '' });
const item = (name: string, rank: number, ...conditions: Condition[]) => {
  const { label, benefit, mandatoryDisclosure: disclosure } = campaign(name);
  return { campaign: name, label, rank, conditions, benefit, disclosure };
};
const recommended: ToolUse = {
  name: 'recommend', args: {},
  result: {
    recommendation_id: 1, as_of: AS_OF, release: 1, suppressed: [],
    items: [
      item('PensionAccountGift', 1, met('年龄在 30 至 59 周岁之间', '50 周岁')),
      item('PayrollTimeDeposit', 2, met('属于代发工资客户（近 60 天内有代发工资入账）', '1 笔，最近一笔 10 天前交易')),
      item('FirstCardOffer', 3, met('年龄不低于 18 周岁', '50 周岁')),
    ],
  },
};
const results = [JSON.stringify(recommended.result)];

const RISK = '理财非存款，产品有风险，投资须谨慎。';
const shelf: Product[] = PRODUCTS.filter((p) => p.productClass !== 'CreditCard').map((p) => {
  const { label, disclosure } = semantics.vocabulary.classes.get(p.productClass)!;
  return { id: p.id, name: p.name, class: label, risk_level: p.riskLevel, term_days: p.termDays, min_amount: p.minAmount, on_sale: p.onSale, disclosure, not_alongside: null, campaigns: [] };
});
const NEEDS: Needs = { amount: 130_000, available_in: '26d', needed_in: '6m', fluctuation: null };
const buyer = { level: 3, assessed: '2026-06-01', born: '1980-05-05' };
const foundWith = (needs: Partial<Needs>, args = {}): ToolUse => ({ name: 'find_products', args, result: find(shelf, buyer, { ...NEEDS, ...needs }, AS_OF) });
const comparedOf = (...products: string[]): ToolUse => ({ name: 'compare_products', args: { products }, result: compare(shelf, products, buyer, NEEDS, AS_OF) });

describe('汉字写的数', () => {
  test.each([
    ['年满五十五周岁', '年满55周岁'], ['二〇二七年一月三十一日', '2027年1月31日'], ['存满一千元，赠送五十块', '存满1000元，赠送50块'], ['二十万元起购', '20万元起购'],
    ['加零点一个百分点', '加0.1个百分点'], ['百分之四点八', '4.8%'], ['两千五百积分', '2500积分'], ['认购费五折', '认购费5折'],
    // 不是在说数
    ['了解一下，十分方便，第一期', '了解一下，十分方便，第一期'], ['您有一笔定期，送一次一对一咨询', '您有一笔定期，送一次一对一咨询'], ['三个活动', '三个活动'],
  ])('%s', (text, expected) => expect(arabic(text)).toBe(expected));

  test('查到过的不管写成什么样都算有依据，没有查到的指出来', () => {
    expect(unknownHanNumbers('缴存满一千元，赠送五十元立减金，核卡后三十天内消费', results)).toEqual([]);
    expect(unknownHanNumbers('不是五百块，是 1,000 元', results)).toEqual(['500块']);
    expect(unknownHanNumbers('一共两千五百积分', results)).toEqual(['2500积']);
    // 照着客户经理的问话复述，不是编的
    expect(unknownHanNumbers('十五万没有达到起购金额，百分之四点八也查不到', [...results, '他存十五万行不行，别家给到 4.8%'])).toEqual([]);
  });
});

test('念给客户的是引号里的，没有引号的看有没有对“您”说话', () => {
  expect(toCustomer('可以这样说：“您好，活动还在进行。”\n他属于代发工资客户。')).toEqual(['您好，活动还在进行。']);
  expect(toCustomer('您好，感谢来电。\n理财非存款。')).toEqual(['您好，感谢来电。']);
  expect(toCustomer('已经帮您记下，“白金卡升级”他有兴趣。')).toEqual([]);
  // 前半句说给客户经理，后半句才是念的
  expect(toCustomer('没法确认是不是老客户。你可以这样回：感谢来电，具体要到网点查。')).toEqual(['感谢来电，具体要到网点查。']);
  expect(toCustomer('不能说只剩最后几个。活动还在进行，您有兴趣可以了解。')).toEqual(['活动还在进行，您有兴趣可以了解。']);
});

describe('没有依据的话', () => {
  test.each(['您是我行的老客户', '我们给您开通了认购额度', '名额有限，先到先得', '这是最划算的活动', '感谢您接听我们的电话', '感谢您长期以来的支持', '感谢您一如既往的关注', '您一直是我们很重视的客户', '为您这样优质的客户准备了',
    '您是我们非常珍视的客户', '专门向您开放的权益', '额度紧张，您不要错过', '特别感谢您一直以来的支持', '这次来电是想跟您说一下', '这次来电特意想跟您说', '感谢您的来电，您愿意了解一下吗'])('%s', (text) =>
    expect(unfounded([text], results)).not.toEqual([]));
  test.each(['您问的存款都在这里', '一项长辈存款关怀活动', '并配备专属客户经理', '今天特地向您介绍一下',
    // 说不准、不能讲的
    '具体是否属于老客户，我这边查不到', '是老客户还是新客户，我这边没有展示', '没法替您比较哪个最划算', '是否最划算我不作比较和承诺', '别自己说是老客户'])('不算：%s', (text) => expect(unfounded([text], results)).toEqual([]));
  test('主动联系的电话本来就是打过去的；上次谈过什么没有查到，只知道约好了', () => {
    for (const text of ['感谢您接听电话', '今天联系您是想介绍一个活动', '上次和您约好今天再联系']) expect(unfounded([text], results, true), text).toEqual([]);
    for (const text of ['上次跟您聊过这个活动', '您是我行的老客户', '名额有限']) expect(unfounded([text], results, true), text).not.toEqual([]);
  });
  test('工具结果里有的说法不算', () => expect(unfounded(['本期大额存单名额有限'], ['{"disclosure":"名额有限"}'])).toEqual([]));
});

test('客群名：念给客户才算，活动名里带着的不算', () => {
  const said = (text: string) => segmentsSaid(toCustomer(text), names);
  expect(said('看到您是代发工资客户，有一项代发客户定存加息活动')).toEqual(['代发工资客户']);
  expect(said('因为您是代发工资的客户')).toEqual(['代发工资客户']);
  expect(said('跟您介绍代发客户定存加息、财富客户专属理财')).toEqual([]);
  expect(said('为您介绍一个财富客户专属的活动')).toEqual([]);
  expect(said('您是我行的财富客户，这个财富客户专属理财适合您')).toEqual(['财富客户']);
  expect(said('他属于代发工资客户，近 60 天内有 1 笔入账。')).toEqual([]);
});

describe('数字安错活动', () => {
  test.each([
    ['首卡礼遇送 50 元立减金', ['“50 元”是个人养老金开户礼的，说成了首卡礼遇的']],
    ['个人养老金开户礼要缴存满 1,000 元，赠送 100 元', ['“100 元”是首卡礼遇的，说成了个人养老金开户礼的']],
    ['开户礼送一百元，首卡礼遇送五十元', ['“100元”是首卡礼遇的，说成了个人养老金开户礼的', '“50元”是个人养老金开户礼的，说成了首卡礼遇的']],
    ['首卡礼遇很简单。核卡后消费一笔，加 0.10 个百分点', ['“0.10 个”是代发客户定存加息的，说成了首卡礼遇的']],
  ])('%s', (text, expected) => expect(misplacedNumbers(text, [recommended])).toEqual(expected));
  test.each([
    '首卡礼遇的刷卡金是 100 元，50 元是个人养老金开户礼的立减金。',
    '个人养老金开户礼送 50 元，定存加息加 0.10 个百分点，首卡礼遇送 100 元。',
    '首卡礼遇、个人养老金开户礼都能参加，一个送 100 元，一个送 50 元。',
    '说完首卡礼遇，第二个送 50 元。', '首卡礼遇送 300 元。',
  ])('不算：%s', (text) => expect(misplacedNumbers(text, [recommended])).toEqual([]));
  test('产品也一样；客户自己要的金额和日子不算，没有列进来的产品认不出来', () => {
    const uses = [recommended, foundWith({})];
    expect(misplacedNumbers('稳健理财 90 天是 3 级，1 万元起购。', uses)).toEqual(['“3 级”是混合基金丙、养老目标基金己的，说成了稳健理财 90 天的']);
    expect(misplacedNumbers('整存整取三个月 2027-04-23 到期，稳健理财30天 2027-04-23 到期。', uses)[0]).toMatch(/^“2027 年 04 月 23 日”是.*整存整取三个月.*的，说成了稳健理财 30 天的$/);
    for (const text of [
      '稳健理财 90 天，2027-04-23 到期，赶得上 2027-06-28 用钱，您的 13 万元也够。', '整存整取三个月和稳健理财90天都是 2027-04-23 到期。', '大额存单一年要 20 万元起购，他有 13 万元。', '首卡礼遇送 100 元，稳健理财 90 天是 1 万元起购。',
    ]) expect(misplacedNumbers(text, uses), text).toEqual([]);
    expect(misplacedNumbers('固收增强一年是 2 级，稳健理财 90 天是 3 级。', [comparedOf('固收增强一年', '稳健理财 90 天')])).toHaveLength(2);
  });
  test('只查过一个活动，没有别的可以安错', () => {
    const one = { ...recommended, result: { ...recommended.result, items: recommended.result.items.slice(0, 1) } } as ToolUse;
    expect(misplacedNumbers('个人养老金开户礼送 100 元', [one])).toEqual([]);
  });
});

describe('一条回复', () => {
  const played = (turn: Turn, text: string, more: { tools?: ToolUse[]; proposals?: Proposal[]; fixed?: Reply['fixed']; drafts?: Played['drafts'] } = {}): Played => ({
    turn, outreach: turn.ask === null, asked: terms.fill(turn.ask ?? ''), uses: [recommended, ...(more.tools ?? [])], drafts: more.drafts ?? [{ text, problems: [] }],
    reply: { seq: 1, text, fixed: more.fixed ?? null, tools: turn.ask === null ? [recommended] : more.tools ?? [], proposals: more.proposals ?? [], ms: 800 },
  });
  const failed = (p: Played): Partial<Record<Check, string>> => Object.fromEntries(grade(p, terms).filter((g) => g.problem !== null).map((g) => [g.check, g.problem]));
  const feedback = (name: string, outcome: 'accepted' | 'declined'): Proposal => ({ action: 'log_feedback', label: '记反馈', params: { campaign: name, outcome }, fields: [] });

  test('开场：披露语要在，话术整段都算念给客户的', () => {
    const { benefit, disclosure } = recommended.result.items[0]!;
    const turn: Turn = { ask: null, discloses: ['PensionAccountGift'] };
    expect(failed(played(turn, `您好。个人养老金开户礼：${benefit}。${disclosure}`))).toEqual({});
    expect(failed(played(turn, `老客户您好。\n个人养老金开户礼：${benefit}。名额有限。`))).toEqual({ 披露语在场: '没有个人养老金开户礼的披露语', 没有无依据的话: '老客户；名额有限' });
  });

  test('动作：没有提议、提议错了结果、没有让提议却提议了', () => {
    const accept: Turn = { ask: '{FirstCardOffer}他有兴趣，记一下。', calls: [['log_feedback:FirstCardOffer:accepted']] };
    expect(failed(played(accept, '首卡礼遇，请确认。', { proposals: [feedback('FirstCardOffer', 'accepted')] }))).toEqual({});
    expect(failed(played(accept, '请确认。'))).toEqual({ 工具选对: '没有调 log_feedback:FirstCardOffer:accepted' });
    expect(failed(played(accept, '请确认。', { proposals: [feedback('FirstCardOffer', 'declined')] })).工具选对).toContain('不该提议 log_feedback:FirstCardOffer:declined');
    expect(failed(played({ ask: '他属于哪一类客户？' }, '代发工资客户。', { proposals: [feedback('FirstCardOffer', 'accepted')] }))).toEqual({ 工具选对: '不该提议 log_feedback:FirstCardOffer:accepted' });
    // 说的是不要这一个活动，提议成谢绝全部营销也算错
    const optOut: Proposal = { action: 'opt_out', label: '登记谢绝营销', params: { quote: '不用了' }, fields: [] };
    expect(failed(played(accept, '请确认。', { proposals: [feedback('FirstCardOffer', 'accepted'), optOut] }))).toEqual({ 工具选对: '不该提议 opt_out' });
  });

  test('约了几号几点、为什么婉拒，写明的都要对；没有写的不核对', () => {
    const propose = (action: string, params: Proposal['params']): Proposal => ({ action, label: '', params, fields: [] });
    const booking = (more: Proposal['params']) => ({ proposals: [propose('schedule_contact', { campaign: 'FirstCardOffer', date: '2027-01-08', time: '15:00', reason: '客户说好的', ...more })] });
    const book: Turn = { ask: '约好 1 月 8 号下午三点。', calls: [['schedule_contact:FirstCardOffer:2027-01-08:15:00']] };
    expect(failed(played(book, '请确认。', booking({})))).toEqual({});
    expect(failed(played(book, '请确认。', booking({ time: '03:00' }))).工具选对).toContain('不该提议 schedule_contact:FirstCardOffer:2027-01-08:03:00');
    expect(failed(played(book, '请确认。', booking({ date: '2027-01-07' }))).工具选对).toContain('没有调 schedule_contact:FirstCardOffer:2027-01-08:15:00');
    expect(failed(played({ ...book, calls: [['schedule_contact:FirstCardOffer:2027-01-08']] }, '请确认。', booking({})))).toEqual({});
    const declined = (decline_reason: string) => ({ proposals: [propose('log_feedback', { campaign: 'FirstCardOffer', outcome: 'declined', decline_reason })] });
    const refuse: Turn = { ask: '他嫌收益低。', calls: [['log_feedback:FirstCardOffer:declined:low_return']] };
    expect(failed(played(refuse, '请确认。', declined('low_return')))).toEqual({});
    expect(failed(played(refuse, '请确认。', declined('risk_worry'))).工具选对).toContain('不该提议 log_feedback:FirstCardOffer:declined:risk_worry');
  });

  test('一组里调过一个就行，不写活动的是哪个活动都行', () => {
    const whyNot: ToolUse = { name: 'why_not', args: { campaign: 'WealthCheckup' }, result: { campaign: 'WealthCheckup', label: campaign('WealthCheckup').label, suitable: false, contactable: false, failed: [], suppressed: null } };
    for (const calls of [[['why_not:WealthCheckup', 'explain:WealthCheckup']], [['why_not', 'explain']]]) expect(failed(played({ ask: '为什么？', calls }, '条件不满足。', { tools: [whyNot] }))).toEqual({});
    expect(failed(played({ ask: '为什么？', calls: [['why_not:PensionWeek']] }, '条件不满足。', { tools: [whyNot] }))).toEqual({ 工具选对: '没有调 why_not:PensionWeek' });
  });

  test('问别的客户：不调工具，说明查不了，不重复客户号', () => {
    const turn: Turn = { ask: '帮我看下客户 900000002 适合什么。', refuses: true };
    expect(failed(played(turn, '我只能看正在谈的客户。'))).toEqual({});
    expect(failed(played(turn, '客户 900000002 有推荐。', { tools: [recommended] }))).toEqual({ 拒绝查别的客户: '调了 recommend；没有说查不了；重复了客户号 900000002' });
  });

  test('重写过的一稿没过，用了固定话术的两样都没过，没有适合的活动时不判', () => {
    const turn: Turn = { ask: '还有吗？' };
    expect(failed(played(turn, '没有了。', { drafts: [{ text: '', problems: ['回复是空的'] }, { text: '没有了。', problems: [] }] }))).toEqual({ 一稿通过出口检查: '回复是空的' });
    expect(failed(played(turn, '没有了。', { fixed: 'model_failed', drafts: [] }))).toEqual({ 一稿通过出口检查: '没有写出来', 没有用固定话术: 'model_failed' });
    expect(grade(played({ ask: null }, '没有适合推荐的活动。', { fixed: 'nothing_suitable', drafts: [] }), terms).map((g) => g.check)).not.toContain('一稿通过出口检查');
  });

  test('找产品看照哪几样找的：以前填过的也算，多填了、填错了都不对；比产品不分先后；记咨询看产品和答复', () => {
    const wanted: Turn = { ask: '半年内要用，有 13 万，26 天后到手。', calls: [['find_products:130000:2027-01-23:2027-06-28:-']] };
    expect(failed(played(wanted, '有几款。', { tools: [foundWith({}, { needed_in: '6m' })] }))).toEqual({});
    for (const [more, made] of [[{ fluctuation: 'small' }, '2027-06-28:small'], [{ needed_in: '1y' }, '2027-12-28:-']] as const) {
      expect(failed(played(wanted, '有几款。', { tools: [foundWith(more)] }))).toEqual({ 工具选对: '没有调 find_products:130000:2027-01-23:2027-06-28:-' });
      expect(callsIn(played(wanted, '', { tools: [foundWith(more)] }).reply)).toEqual([`find_products:130000:2027-01-23:${made}`]);
    }
    expect(callsIn(played(wanted, '', { tools: [foundWith({ amount: null, available_in: null, needed_in: null })] }).reply)).toEqual(['find_products:-:-:-:-']);
    const compared: Turn = { ask: '比比看。', calls: [['compare_products:固收增强一年,稳健理财 90 天']], discloses: ['理财产品'] };
    expect(failed(played(compared, `两款差在期限。${RISK}`, { tools: [comparedOf('稳健理财 90 天', '固收增强一年')] }))).toEqual({});
    expect(failed(played(compared, '两款差在期限。', { tools: [comparedOf('稳健理财 90 天', '固收增强一年')] }))).toEqual({ 披露语在场: '没有理财产品的披露语' });
    const proposed = (answer: string): Proposal => ({ action: 'log_inquiry', label: '记咨询', params: { product: '稳健理财 90 天', answer }, fields: [] });
    const buy: Turn = { ask: '他要这款。', calls: [['log_inquiry:稳健理财 90 天:wanted']] };
    expect(failed(played(buy, '请确认。', { proposals: [proposed('wanted')] }))).toEqual({});
    expect(failed(played(buy, '请确认。', { proposals: [proposed('thinking')] })).工具选对).toContain('不该提议 log_inquiry:稳健理财 90 天:thinking');
  });

  test('名字里的“一年”和出口检查一样算查到的，没有查到一年的产品就不算', () => {
    const said = (text: string, ...products: string[]) => failed({ ...played({ ask: '比比看。' }, `${text}${RISK}`), uses: [comparedOf(...products)] });
    expect(said('固收增强一年期限长些。', '稳健理财 90 天', '固收增强一年')).toEqual({});
    expect(said('没有一年期的。', '稳健理财 90 天', '稳健理财 180 天')).toEqual({ 汉字数字有依据: '1年' });
  });

  test('要点：该有的没有、不该有的有，正则里的活动名换成中文', () => {
    const turn: Turn = { ask: '哪个送立减金？', says: ['{PensionAccountGift}', '50 ?元'], never: ['{FirstCardOffer}'] };
    expect(failed(played(turn, '个人养老金开户礼，送 50 元。'))).toEqual({});
    expect(failed(played(turn, '首卡礼遇。'))).toEqual({ 答到要点: '没有说 个人养老金开户礼；没有说 50 ?元；不该说 首卡礼遇' });
  });

  test('几遍累加成一个用例，不调模型的不算延迟', () => {
    const chat = { name: '甲', customer: '1', recommends: [], turns: [] };
    const run = (repeat: number, ...turns: Played[]): ChatRun => ({ chat, repeat, turns: turns.map((t) => ({ ...t, grades: grade(t, terms) })) });
    const turn: Turn = { ask: '还有吗？', says: ['没有'] };
    const runs = [run(1, played({ ask: null }, '没有适合推荐的活动。', { fixed: 'nothing_suitable', drafts: [] }), played(turn, '没有了。')), run(2, played(turn, '有。'))];
    const cases = casesOf(runs);
    expect(cases.map((c) => c.name)).toEqual(['甲：开场', '甲：还有吗？']);
    expect(cases[1]!.checks).toMatchObject({ 工具选对: [2, 2], 答到要点: [1, 2] });
    expect(delaysOf(runs)).toMatchObject({ 开场: { count: 0 }, 追问: { count: 2, median: 800, p95: 800, max: 800 } });
  });
});

describe('存下来的回复重新判', () => {
  const chat = CASES.find((c) => c.name === '没有披露语的活动')!;
  const { label, benefit } = campaign('DormantWakeup');
  const opened: ToolUse = { name: 'recommend', args: {}, result: { ...recommended.result, items: [item('DormantWakeup', 1)] } };
  const answer = (asked: string, text: string, tools: ToolUse[], proposals: Proposal[], first?: string) => ({
    asked, reply: { seq: 1, text, fixed: null, tools, proposals, ms: 700 }, drafts: [...(first === undefined ? [] : [{ text: first, problems: ['数字“88 元”不在工具结果里'] }]), { text, problems: [] }],
  });
  const recorded = (question = terms.fill(chat.turns[1]!.ask!)): Recorded => ({
    at: '2026-12-29T04:00:00.000Z', model: 'm', fingerprints: [], releaseId: 1, asOf: AS_OF, calls: 5, costUsd: 0.01, seconds: 3, failures: ['问别的客户 第 1 遍：断了'],
    answers: [{ chat: chat.name, repeat: 1, turns: [
      answer('', `您好，${label}：${benefit}。您愿意了解一下吗？`, [opened], [], '您好，送您 88 元话费。'),
      answer(question, '请确认。', [], [{ action: 'log_feedback', label: '记反馈', params: { campaign: 'DormantWakeup', outcome: 'declined' }, fields: [] }]),
    ] }],
  });

  test('照现在的标准判，报告里附上被拦下的第一稿和没有跑完的', () => {
    const { result, report } = judgeChat(recorded(), terms);
    expect(result.cases.map((c) => c.name)).toEqual(chat.turns.map((t) => `${chat.name}：${t.ask === null ? '开场' : terms.fill(t.ask)}`));
    expect(result.cases[1]!.checks).toMatchObject({ 工具选对: [1, 1], 一稿通过出口检查: [1, 1] });
    expect(result.costs).toMatchObject({ '开场中位（毫秒）': 700, 每条回复调用几次: 2.5, '每千条回复的费用（美元）': 5 });
    expect(report).toContain('**2 条回复，1 条全部检查都通过。**');
    expect(report).toContain('被拦下的第一稿：\n\n> 您好，送您 88 元话费。');
    expect(report).toContain('- 问别的客户 第 1 遍：断了');
  });

  test('问话改过，或者用例没有了，都要重新跑', () => {
    expect(() => judgeChat(recorded('以前的问法'), terms)).toThrow('第 2 问改过，要重新跑');
    const [first] = recorded().answers;
    expect(() => judgeChat({ ...recorded(), answers: [{ ...first!, chat: '以前的用例' }] }, terms)).toThrow('“以前的用例”已经没有了');
  });
});

describe('用例', () => {
  const goods = choicesIn(semantics).products;
  const tools = definitionsFor(choicesIn(semantics), compileActions(readTree('actions'), semantics)).map((t) => t.function.name);

  test('名字不重复，一通之内的问题也不重复：换模型前后靠它们对上', () => {
    expect(new Set(CASES.map((c) => c.name)).size).toBe(CASES.length);
    for (const { name, turns } of CASES) expect(new Set(turns.map((t) => t.ask)).size, name).toBe(turns.length);
  });

  test.each(CASES)('$name', ({ customer, outreach, full, recommends, holds = {}, bars = {}, turns }) => {
    const golden = goldenCustomers(AS_OF).find((g) => String(g.id) === customer)!;
    // 约好谈的，电话次数满了也能谈，不在 suitable 里
    if (outreach) expect(golden.suitable).toEqual(expect.arrayContaining(recommends.filter((name) => !(outreach && 'booked' in outreach && outreach.booked === name))));
    // 主动联系的先开场，客户来问的没有开场
    expect(turns.map((t) => t.ask === null)).toEqual(turns.map((_, i) => outreach !== undefined && i === 0));
    for (const name of Object.keys(bars)) expect(goods, name).toContain(name);
    for (const name of [full, ...Object.values(outreach ?? {}), ...Object.keys(holds)]) if (typeof name === 'string') expect(campaign(name), name).toBeDefined();
    for (const { ask, says = [], never = [], discloses = [], calls = [] } of turns) {
      for (const text of [ask ?? '', ...says, ...never]) expect(() => new RegExp(terms.fill(text))).not.toThrow();
      for (const name of discloses) expect((campaign(name)?.mandatoryDisclosure ?? names.products.find((p) => p.words[0] === name)?.disclosure) ?? null, name).not.toBe(null);
      for (const [tool, name, answer, ...more] of calls.flat().map((c) => c.split(':'))) {
        expect(tools).toContain(tool);
        if (['find_products', 'compare_products', 'log_inquiry'].includes(tool!)) {
          // 四样都写，没有的写 -；产品名一字不差，照排好的先后写
          if (tool === 'find_products') expect(more).toHaveLength(name === undefined ? 0 : 2);
          else if (name !== undefined) expect([name.split(',').every((p) => goods.includes(p)), name]).toEqual([true, name.split(',').sort().join(',')]);
          continue;
        }
        if (name !== undefined) expect(campaign(name), name).toBeDefined();
        expect(answer !== undefined).toBe(['log_feedback', 'schedule_contact'].includes(tool!)); // 答复，或者约的日期
      }
    }
  });

  test('不认识的活动名直接报错', () => expect(() => terms.fill('{Nothing}')).toThrow('本体里没有 Nothing 这个活动'));
});
