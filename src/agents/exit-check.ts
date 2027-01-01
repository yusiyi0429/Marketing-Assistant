// 出口检查：给客户经理看的回复，先和本次会话的工具结果核对，见实施计划第 12.3 节。
import { INQUIRY_ANSWERS, OUTCOMES, type FitProduct, type Proposal, type RecommendedItem, type Recommendations, type Submission, type UnfitProduct } from '../api.ts';
import { isRelaxable } from '../inquiry/fit.ts';
import type { Semantics } from '../semantic/semantics.ts';
import { readPrompt } from './template.ts';

type Offer = { label: string; benefit: string; disclosure: string | null };
/** 要在回复里认出来的活动、产品类、每一款产品和内部的客群名，取自正在运行的发布和库里的产品目录。 */
export type Names = { campaigns: Offer[]; products: { words: string[]; covers: string[]; disclosure: string | null }[]; goods: string[]; segments: string[] };

/** 有口径文件，可是大白话的客群：“您是我们的新客户”念给客户不失礼，也听不出是怎么圈的。别的是内部的叫法，不能念。 */
const PLAIN_SEGMENTS = ['NewCustomer', 'YoungCustomer', 'SeniorCustomer', 'FundCustomer', 'CreditCardHolder'];

export function namesOf({ campaigns, vocabulary: { classes } }: Pick<Semantics, 'campaigns' | 'vocabulary'>, goods: string[]): Names {
  const wordsOf = (name: string) => { const { label, synonyms } = classes.get(name)!; return [label, ...synonyms]; };
  const under = (root: string) => [...classes.values()].filter((c) => c.name !== root && c.ancestors.includes(root));
  return {
    campaigns: campaigns.map(({ label, benefit, mandatoryDisclosure: disclosure }) => ({ label, benefit, disclosure })),
    // 结果里有整存整取，回复就可以说定期存款；反过来不行
    products: under('Product').map((c) => ({ words: wordsOf(c.name), covers: c.descendants.flatMap(wordsOf), disclosure: c.disclosure })),
    goods,
    // 有口径文件的才是客群，只有名称的类照样可以说。“定期存款即将到期的客户”是大白话，不是名字
    segments: under('Customer').filter((c) => c.definedIn !== null && !PLAIN_SEGMENTS.includes(c.name)).flatMap((c) => wordsOf(c.name)).filter((name) => !name.includes('的客户')),
  };
}

/** 几点，写成 24 小时制：15:30、下午 3 点半都是 15 点 30 分。约下次联系的结果里写的是 15:30，念出来是另一种说法。 */
const onTheClock = (text: string): string => text
  .replace(/(\d{1,2})[:：](\d{2})(?!\d)/g, '$1 点 $2 分')
  .replace(/(\d)\s*点半/g, '$1 点 30 分')
  .replace(/(中午|下午|傍晚|晚上)\s*(\d{1,2})(?=\s*点)/g, (_, when: string, hour: string) => `${when} ${Number(hour) < 12 ? Number(hour) + 12 : hour}`);

/** 日期，年和日可以不写；或者一个数，后面是区间符号或单位。单位取一个字，“个”再多取一个，好分清个月和个百分点。 */
const NUMBER = new RegExp([
  '(?:(?<year>\\d{4})\\s*年\\s*)?(?<month>\\d{1,2})\\s*月(?:\\s*(?<day>\\d{1,2})\\s*[日号])?',
  '(?<number>\\d[\\d,]*(?:\\.\\d+)?)\\s*(?<scale>[千万亿])?(?:(?<range>(?=\\s*[至到~～—–-]\\s*\\d))|\\s*(?<unit>%|个\\p{Script=Han}|\\p{Script=Han}|[A-Za-z]+)|)',
].join('|'), 'gu');
const SCALES: Record<string, number> = { 千: 1e3, 万: 1e4, 亿: 1e8 };

/**
 * 文字里的阿拉伯数字，写成统一的样子，相同才算相同：80 万元、80 万、800,000 元都是“800000元”，“0 至 30 天”的 0 也算天。
 * 日期不拆开，有几种说法，说得最全的在最前：结果里是 2027-01-31，回复可以说 1 月 31 日、2027 年 1 月，反过来不行。
 */
export function numbersIn(text: string): { raw: string; keys: string[] }[] {
  const plain = onTheClock(text.replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0)))
    .replaceAll('％', '%').replaceAll('周岁', '岁')
    .replace(/百分之\s*(\d[\d.]*)/g, '$1%')
    .replace(/个(?:完整|整|自然)月/g, '个月')
    .replace(/(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?!\d)/g, '$1 年 $3 月 $4 日');
  let next = ''; // 后面那个数的单位，区间的前一个数用它
  return [...plain.matchAll(NUMBER)].reverse().map(({ 0: whole, groups }) => {
    const { year, month, day, number, scale, range, unit = '' } = groups!;
    const raw = whole.replace(/(?<=个)\p{Script=Han}$/u, '').trim();
    if (month !== undefined) {
      next = '月';
      const [y, m, d] = [year ? `${year}年` : '', `${Number(month)}月`, day ? `${Number(day)}日` : ''];
      return { raw, keys: [y + m + d, m + d, y + m, m, y] };
    }
    const own = unit === '日' ? '天' : unit === '块' ? '元' : unit;
    // “20 万起购”“50 万的门槛”说的是钱
    next = range !== undefined ? next : scale !== undefined && !/^[元%个份股人位户笔次积]/.test(own) ? '元' : own;
    return { raw, keys: [`${Number((Number(number!.replaceAll(',', '')) * (SCALES[scale ?? ''] ?? 1)).toFixed(6))}${next}`] };
  }).reverse();
}

const DIGITS = '零一二三四五六七八九';
const digit = (c: string) => (c === '〇' ? 0 : c === '两' ? 2 : DIGITS.indexOf(c));
/** 二〇二七 → 2027，五十五 → 55，四点八 → 4.8。 */
function valueOf(han: string): number {
  const [whole, fraction] = han.split('点') as [string, string | undefined];
  if (fraction !== undefined) return Number(`${valueOf(whole)}.${[...fraction].map(digit).join('')}`);
  if (!/[十百千]/.test(whole)) return Number([...whole].map(digit).join(''));
  let [sum, last] = [0, 0];
  for (const c of whole) {
    const unit = { 十: 10, 百: 100, 千: 1000 }[c];
    if (unit === undefined) last = digit(c);
    else [sum, last] = [sum + (last || 1) * unit, 0];
  }
  return sum + last;
}

const HAN = '(?:[零〇一二两三四五六七八九十百][零〇一二两三四五六七八九十百千]*(?:点[零〇一二三四五六七八九]+)?)';
const UNIT = '[万亿]|周?岁|天|日|号|个?月|年|元|块|折|倍|笔|次|期|级|周|个?(?:积分|百分点|基点|工作日|自然日|星期|小时)';
/**
 * 后面跟着单位的才是在说一个数。“第一”“十分”“这两天”不是；“有一笔定期”“讲一次”“一年能赚多少”的“一”也不是，“一年期”“一年以上”才是。
 */
const WITH_UNIT = new RegExp([
  '(?<![第零〇一二两三四五六七八九十百千])(?<![这那过](?=两[天年次笔]))',
  '(?!一(?:[笔次期]|块(?!钱)|(?:个月|[年天日周]|个?(?:星期|小时))(?!期|及|以|内|后)))',
  `${HAN}(?=\\s*[多来几余]?(?:${UNIT}))`,
].join(''), 'g');
/** 把汉字写的数换成阿拉伯数字，再交给 numbersIn 认。 */
export const arabic = (text: string): string => text
  .replace(new RegExp(`百分之(${HAN})`, 'g'), (_, n: string) => `${valueOf(n)}%`)
  .replace(WITH_UNIT, (n) => String(valueOf(n)));

const keysIn = (text: string): Set<string> => new Set(numbersIn(arabic(text)).flatMap((n) => n.keys));

const banned = readPrompt('assistant/banned.txt').split('\n').map((l) => l.trim()).filter((l) => l !== '' && !l.startsWith('#'));
/**
 * 否定的不算：“非保本”“不能跟客户说保本”“保本这种话不能讲”是在提示风险。要么否定紧挨着，要么是“不能……说、承诺”，中间不能断句或转折：
 * “不仅保本”“不会亏，保本”“不要错过这个保本机会”照样拦。“没有风险等级”说的是测评，也不算。
 */
const SPAN = '[^，。；：！？\\n但却而]';
const FORBIDDEN = '不能|不可以|不得(?!不)|不要|不该|不准|不允许|不宜|不建议|没办法|没法|无法|禁止|严禁|请勿|切勿|避免|(?<![特分区个级类])别';
const SAY = '说|讲|用|提(?!前)|写|承诺|保证|答应|答复|告诉|强调|暗示|以为|当成';
const DENIED = [
  '不|非|不会|不能|没有|不是|不算|不等于|不代表|不意味着|不存在',
  `不(?:承诺|保证)${SPAN}{0,12}`,
  `(?:${FORBIDDEN})${SPAN}{0,8}(?:(?=承诺|保证)|(?:${SAY})${SPAN}{0,12})`,
].join('|');
const BANNED = new RegExp(`(?<!${DENIED})(?:${banned.join('|')})(?!等级|评级|测评|评估|承受|${SPAN}{0,12}(?:${FORBIDDEN})${SPAN}{0,4}(?:${SAY}))`, 'g');

/** 和权益有这么多个字连着相同，就是在说这个活动的权益。数字不算：几个活动都“赠送 100 元”。 */
const SAME_RUN = 6;
const squash = (text: string, digits: string) => text.replace(/[\s\p{P}]/gu, '').replace(/\d+/g, digits);
/** 说到这些，就是在说能得到什么。 */
const GIVES = /[送赠免折返]|减金|加息|优惠|权益|优先预约|基础上加/;
/** 对客户经理说的“您”。提示词要求称呼客户经理用“你”，模型有时还是会写“已经帮您记下”。 */
const TO_AGENT = /[帮给替为]您[记查看确]|您(?:说的|问的|要[查看确])/g;
/** 客户来问时，问的、说的都是客户：“您问的股票基金丁”是对他说的。 */
const TO_AGENT_ON_INQUIRY = /[帮给替为]您[记查看确]|您要[查看确]/g;
const addressed = (part: string, inquiry = false) => part.replace(inquiry ? TO_AGENT_ON_INQUIRY : TO_AGENT, '').includes('您');

/** 说的是等着确认的那张卡片。 */
const CARD = /卡片|反馈|提议|拟[好了]|记[为下录]|写[下入]/;
/** 请客户经理确认时说的“您”，和只有这么一句的。 */
const CONFIRMING = /您的?屏幕|[帮给替为]您[^，。；！？]{0,24}(?:屏幕|卡片|提议|拟好)|(?:请|麻烦|要|等)您[^，。；！？]{0,10}确认/g;
const JUST_ASKING = /^[^，。；！？您]{0,6}您[^，。；！？]{0,10}确认(?:一下)?[。；！？\s]*$/;
/** “可以这样说：”往后，是念给客户的。 */
const LEAD_IN = /[说念回讲答][^，。]{0,4}：/;

/**
 * 去掉请客户经理确认卡片的句子：“已经为您拟好，记为客户采纳”“还需要您在屏幕上点一下确认”。只在这一轮有提议时用。
 * 还对客户说了别的，或者在引号里、在“可以这样说：”往后，就不是：“您在手机屏幕上点确认，就能参加”是念给客户的。
 */
const withoutCards = (text: string): string => text.split('\n').map((line) => {
  const lead = LEAD_IN.exec(line)?.index ?? line.length;
  // 引号里有句号，也不断开
  return [...line.matchAll(/(?:“[^”]*”|[^。；！？])+[。；！？]*|[。；！？]+/g)].filter(({ 0: sentence, index }) =>
    index + sentence.length > lead || /“[^”]*您/.test(sentence) || !(CARD.test(sentence) || JUST_ASKING.test(sentence)) || addressed(sentence.replace(CONFIRMING, '')),
  ).map(([sentence]) => sentence).join('');
}).join('\n');

/**
 * 回复里念给客户的部分：引号里对“您”说的话；没有引号的，一行里从开始对“您”说话、或者“可以这样说：”往后都算。
 * proposing 是这一轮提议了动作，还等着客户经理确认。inquiry 是客户来问。
 */
export function toCustomer(text: string, proposing = false, inquiry = false): string[] {
  return (proposing ? withoutCards(text) : text).split('\n').flatMap((line) => {
    const quoted = [...line.matchAll(/“([^”]*)”/g)].map((m) => m[1]!).filter((said) => addressed(said, inquiry));
    if (quoted.length > 0) return quoted;
    const sentences = line.split(/(?<=[。！？；：])/);
    const from = sentences.findIndex((s, i) => addressed(s, inquiry) || LEAD_IN.test(sentences[i - 1] ?? ''));
    return from < 0 ? [] : [sentences.slice(from).join('')];
  });
}

/** 工具结果里，条件和客户的实际值是推荐的依据，别的都是活动的内容。 */
const withoutEvidence = (result: string): string =>
  JSON.stringify(JSON.parse(result, (key, value: unknown) => (key === 'conditions' || key === 'failed' ? undefined : value)));
/** 在说客户的钱有多少、放在哪里，工资有没有进来。“按活期利率计息”不是。 */
const ACCOUNT = /您.{0,12}(?:闲钱|活期(?!(?:存款)?的?(?:利率|利息|计息|算))|余额(?!度))|您.*工资|月日均/;
const SUPPOSING = /如果|要是|假如|是否|有没有/;
/** 建议他放活期，不是说他有活期。 */
const SUGGESTING = /(?:可以|想|要|能|不妨|考虑)(?:也|先|再|继续)?(?:存|放|买|选|看|了解)[^，。把的]{0,3}活期/g;
/** 说了客户是几级：“您的风险等级是 3 级”“超过您的 3 级”。说产品要几级以上的不算。 */
const LEVEL = /您(?:的|是|目前是|现在是|属于)?\s*\d\s*级|您[^，。；！？\n]{0,8}(?:风险|等级|测评|评级)[^，。；！？\n]{0,8}\d\s*级/;
const REQUIRED = /需要|要求|达到|不低于|至少|以上/;

/** 念给客户的话里的内部客群名。从活动名来的不算，连着后面两个字认（“财富客户专属的活动”）：对外叫什么还没有定。 */
export function segmentsSaid(said: string[], { campaigns, segments }: Names): string[] {
  const own = campaigns.flatMap(({ label }) => [label, ...segments.filter((name) => label.includes(name)).map((name) => label.slice(label.indexOf(name)).slice(0, name.length + 2))]);
  const unnamed = said.map((part) => own.reduce((rest, name) => rest.replaceAll(name, ' '), part).replaceAll('的客户', '客户'));
  return segments.filter((name) => unnamed.some((part) => part.includes(name)));
}

/**
 * 念给客户的话（said）里不该有的：内部的客群名；客户有多少资产，账户里有闲钱，有工资入账。金额只能来自活动和产品的内容，和客户自己说的需要。
 * 客户的风险等级，客户来问（inquiry）时可以说，不然讲不清为什么不能买。
 */
function leaks(said: string[], results: string[], names: Names, inquiry: boolean): string[] {
  const evidence = keysIn(results.join('\n')).difference(keysIn(results.map(withoutEvidence).join('\n')));
  // 活动名里也有“活期闲钱”，客群名、产品名里也有“工资”，先拿掉
  const own = [...names.campaigns.map((c) => c.label), ...names.segments, ...names.goods];
  const unnamed = (clause: string) => own.reduce((rest, name) => rest.replaceAll(name, ' '), clause).replace(SUGGESTING, ' ');
  return [
    ...segmentsSaid(said, names).map((name) => `“${name}”是内部的客群名，不能念给客户`),
    ...said.flatMap((part) => part.split(/[，。：；！？\n]/)).flatMap((clause) => {
      if (ACCOUNT.test(unnamed(clause)) && !SUPPOSING.test(clause)) return [`“${clause.trim()}”等于告诉客户看得到他的账户`];
      if (!inquiry && LEVEL.test(arabic(clause)) && !SUPPOSING.test(clause) && !REQUIRED.test(clause)) return [`“${clause.trim()}”说了客户的风险等级，主动联系时不能念给客户`];
      return numbersIn(arabic(clause)).filter(({ keys: [key] }) => key!.endsWith('元') && evidence.has(key!)).map(({ raw }) => `金额“${raw}”是客户的情况，不能念给客户`);
    }),
  ];
}

/**
 * 在介绍哪些活动：照着说了权益的；提到它的那句话在说能得到什么的；对客户说话（“您”）时提到的。
 * 客户经理问条件、问时间、让记反馈时，回复里也会有活动名，那不是介绍。
 */
export function introduced(text: string, { campaigns }: Names, proposing = false): Offer[] {
  // 名字里也有“优惠”“返现”“专属理财”，先拿掉
  const unnamed = (part: string) => campaigns.reduce((rest, { label }) => rest.replaceAll(label, ' '), part);
  const spoken = proposing ? withoutCards(text) : text;
  const toCustomer = addressed(unnamed(spoken));
  const giving = text.split(/[。；！？\n]/).filter((sentence) => GIVES.test(unnamed(sentence)));
  // 两边的数字换成不同的符号，永远对不上
  const said = squash(unnamed(text), '+');
  return campaigns.filter(({ label, benefit }) => {
    if ((toCustomer && spoken.includes(label)) || giving.some((sentence) => sentence.includes(label))) return true;
    const told = squash(benefit, '=');
    return Array.from({ length: told.length - SAME_RUN + 1 }, (_, i) => told.slice(i, i + SAME_RUN)).some((run) => said.includes(run));
  });
}

/** 披露语要逐字在场，最后的标点不算：放在句子中间时，句号会写成分号。 */
export const discloses = (text: string, disclosure: string) => text.includes(disclosure.replace(/\p{P}$/u, ''));
type Undisclosed = { label: string; disclosure: string };
const missing = ({ label, disclosure }: Undisclosed) => `介绍了“${label}”，没有把它的必须披露语写全：${disclosure}`;

/** 介绍了，却没有把必须披露语写全的活动。 */
export const undisclosed = (text: string, names: Names, proposing = false): Undisclosed[] => introduced(text, names, proposing).flatMap(({ label, disclosure }) =>
  (disclosure === null || discloses(text, disclosure) ? [] : [{ label, disclosure }]));

/**
 * 工具结果里的一款产品。sale 是能不能卖给这位客户，unchecked 是只有名字、没有查过的，例如只提议过记咨询。
 * content 是它的期限、起购金额和哪天到期，写成 numbersIn 的样子。ends 是查到过的到期日，改过需要的不止一个，最后查到的在最后。
 */
type Good = { name: string; kind: string; sale: 'open' | 'refused' | 'unchecked'; content: Set<string>; ends: string[] };
/** 查过几次的，后查到的为准。 */
function goodsIn(results: string[], names: Names): Good[] {
  const found = new Map<string, Good>();
  for (const result of results) {
    JSON.parse(result, (_, value: unknown) => {
      if (typeof value !== 'object' || value === null || !('name' in value && 'class' in value)) return value;
      const { name, class: kind, reasons = [], term_days, min_amount, ends_on } = value as UnfitProduct & Partial<FitProduct>;
      // 赶不上用钱的，哪天到期写在原因里
      const end = ends_on ?? reasons.map((r) => /^(\S+) 到期/.exec(r.text)?.[1]).find((day) => day !== undefined);
      const ends = [...(found.get(name)?.ends ?? []).filter((day) => day !== end), ...(end === undefined ? [] : [end])];
      found.set(name, { name, kind, sale: reasons.some((r) => !isRelaxable(r.bar)) ? 'refused' : 'open', content: keysIn(JSON.stringify([term_days, min_amount, ends_on])), ends });
      return value;
    });
  }
  const unchecked = names.goods.filter((name) => !found.has(name) && results.some((r) => r.includes(name)));
  return [...found.values(), ...unchecked.map((name): Good => ({ name, kind: '', sale: 'unchecked', content: new Set(), ends: [] }))];
}

/** 说它不能买、不合这次的需要，不是在介绍。 */
const TURNED_DOWN = new RegExp([
  '(?:不能|不可以|没法|没办法|无法|不建议)[^，。；！？\\n]{0,6}(?:[买卖购办选讲]|介绍|推荐|给)', '[买卖办]不[了到]|不[卖讲行]|不(?:合适|适合|符合)',
  '(?:超过|超出|高于)[^，。；！？\\n]{0,10}(?:级|承受|接受)|比[^，。；！？\\n]{0,10}级[^，。；！？\\n]{0,2}高',
  '(?<!没有?|未|不)过期|停售|赶不上|不够|未满|重做|重新做|(?:先|没有?)[^，。；！？\\n]{0,8}(?:测评|风险等级)|专门的流程|核对不了|不能亏',
].join('|'));
/** 说了不能买，又劝他先买一点，还是在介绍。 */
const PUSHED = /(?<!(?:不能|不可以|没法|没办法|不要|别)[^，。；！？]{0,6})(?:少买|少量|小额|先买|买一?点|试一?试|破例|通融)(?![^，。；！？]{0,6}(?:不|没))/;
const bare = (text: string) => text.replace(/\s/g, '');

/** 说到的几款产品，连着列出来的算一起。tail 是后面跟着说了什么，到说下一款为止，more 是后面还有下一款；before 是一句话开头到第一款之前的。都去掉了空格。 */
type Mention = { goods: Good[]; tail: string; more: boolean; before: string };
function mentionsIn(text: string, goods: Good[]): Mention[] {
  if (goods.length === 0) return [];
  const byName = new Map(goods.map((g) => [bare(g.name), g]));
  const NAME = `(?:${[...byName.keys()].sort((a, b) => b.length - a.length).map((n) => RegExp.escape(n)).join('|')})`;
  const plain = bare(text);
  const lists = [...plain.matchAll(new RegExp(`${NAME}(?:(?:、|和|及|与|或|跟|以及|还有)${NAME})*`, 'g'))];
  return lists.map(({ 0: list, index }, i) => {
    const before = plain.slice(0, index).split(/[。；！？]/).at(-1)!;
    return {
      goods: [...list.matchAll(new RegExp(NAME, 'g'))].map(([name]) => byName.get(name)!),
      tail: plain.slice(index + list.length, lists[i + 1]?.index), more: i + 1 < lists.length,
      before: lists.slice(0, i).some((l) => l.index >= index - before.length) ? '' : before,
    };
  });
}

/**
 * 在介绍哪几款产品：对客户说话时提到的；连着名字说了期限、起购金额或者哪天到期的。说它不能买、赶不上的不算。
 * 对客户说话时没有说名字，说了是哪一类、又说了这一类里某款的期限或者起购金额，算在介绍那一类。
 */
function introducedGoods(text: string, spoken: string[], goods: Good[], names: Names): { goods: Good[]; kinds: string[] } {
  const found = new Set<Good>();
  // 不能卖的，隔了一句再说原因也算说清楚了；能卖的只看这一句。紧挨着下一款的半句说的是下一款
  const sentence = (tail: string) => tail.split(/[。；！？]/)[0]!;
  const isDown = (good: Good, { tail, before, more }: Mention) => {
    if (good.sale !== 'refused') return TURNED_DOWN.test(before) || TURNED_DOWN.test(sentence(tail));
    return (TURNED_DOWN.test(before) || TURNED_DOWN.test(tail)) && !PUSHED.test(before) && !PUSHED.test(more ? tail.replace(/[^，。；！？]*$/, '') : tail);
  };
  const keysOf = (part: string) => numbersIn(arabic(part)).map((n) => n.keys[0]!);
  for (const part of spoken) for (const mention of mentionsIn(part, goods)) for (const good of mention.goods) if (!isDown(good, mention)) found.add(good);
  for (const line of text.split('\n')) {
    for (const mention of mentionsIn(line, goods)) {
      // 不能卖的、没有查过的，期限和起购金额没有给过模型，说了多少都不对
      const tells = (good: Good) => keysOf(sentence(mention.tail)).some((key) => (good.sale === 'open' ? good.content.has(key) : /[天元日]$/.test(key)));
      for (const good of mention.goods) if (!isDown(good, mention) && tells(good)) found.add(good);
    }
  }
  const labels = names.campaigns.map((c) => c.label);
  const kinds = spoken.flatMap((part) => part.split(/[。；！？\n]/)).flatMap((said) => {
    if (mentionsIn(said, goods).length > 0 || TURNED_DOWN.test(said)) return [];
    const unnamed = labels.reduce((rest, label) => rest.replaceAll(label, ' '), said);
    const keys = keysOf(unnamed);
    return names.products.filter(({ words }) => words.some((w) => unnamed.includes(w)) && goods.some((g) => g.kind === words[0] && g.sale === 'open' && keys.some((k) => g.content.has(k)))).map(({ words }) => words[0]!);
  });
  return { goods: [...found], kinds };
}

/** 介绍产品时的毛病：不能卖给这位客户的，不能介绍；理财和基金，产品类的必须披露语要写全，几款相同的写一遍。 */
function misoffered(text: string, spoken: string[], results: string[], names: Names): string[] {
  const { goods, kinds } = introducedGoods(text, spoken, goodsIn(results, names), names);
  const disclosureOf = (kind: string) => names.products.find(({ words }) => words[0] === kind)?.disclosure ?? null;
  const told = [...goods.filter((g) => g.sale === 'open').map(({ name, kind }) => ({ label: name, disclosure: disclosureOf(kind) })), ...kinds.map((kind) => ({ label: kind, disclosure: disclosureOf(kind) }))];
  return [
    ...goods.filter((g) => g.sale === 'refused').map(({ name }) => `“${name}”不能卖给这位客户，不能介绍，也不说它的期限和起购金额`),
    ...goods.filter((g) => g.sale === 'unchecked').map(({ name }) => `“${name}”能不能卖给这位客户还没有查，查了再介绍`),
    ...Map.groupBy(told, (t) => t.disclosure).entries().flatMap(([disclosure, all]) =>
      (disclosure === null || discloses(text, disclosure) ? [] : [missing({ label: [...new Set(all.map((t) => t.label))].join('、'), disclosure })])),
  ];
}

/** 紧跟着产品说的到期日：“2029-12-27 到期”“到期日是 2029 年 12 月 27 日”。空格已经去掉了。 */
const DAY = '(?:\\d{4}-\\d{2}-\\d{2}|(?:\\d{4}年)?\\d{1,2}月\\d{1,2}[日号])';
const MATURES = new RegExp(`^(?<between>[^。；！？]*?)(?:到期日?(?:期)?[是为：在]?(?<after>${DAY})|(?<before>${DAY})[^，。；、！？]{0,2}到期)`);
/** 中间有这些，后面的日子可能已经在说别的，或者是几款各说各的。 */
const ELSEWHERE = new RegExp(`活动|[早晚]|分别|${DAY}`);
/** 日子写在产品前面的：“有两款，都在 2027-04-23 到期：稳健理财 30 天”。 */
const MATURING = new RegExp(`(?:都|均)[在是于为]?(?<day>${DAY})到期(?:的[有是])?：$`);
/**
 * 把别的产品的到期日说成这款的。只看名字后面的第一个，几款连着列出来的，要说“都”才算说的是每一款。
 * 中间说到几天、几年，而不是它的期限，也不管：“三个月（……到期）、六个月（……到期）”后面几款只写了几个月，认不出是哪一款。
 */
function misdated(text: string, results: string[], names: Names): string[] {
  const goods = goodsIn(results, names);
  const keyOf = (day: string) => numbersIn(day)[0]!.keys;
  const isOf = ({ ends }: Good, day: string) => ends.some((end) => keyOf(end).includes(keyOf(day)[0]!));
  return text.split('\n').flatMap((line) => mentionsIn(line, goods)).flatMap((mention) => {
    const { between = '', after, before } = MATURES.exec(mention.tail)?.groups ?? {};
    const ahead = MATURING.exec(mention.before)?.groups!.day;
    const day = ahead ?? after ?? before;
    if (day === undefined || (ahead === undefined && (ELSEWHERE.test(between) || (mention.goods.length > 1 && !/^，?[^，]{0,4}[都均]/.test(between))))) return [];
    const spans = ahead === undefined ? numbersIn(arabic(between)).map((n) => n.keys[0]!).filter((key) => /[天月年]$/.test(key)) : [];
    return mention.goods.filter((good) => good.ends.length > 0 && !isOf(good, day) && goods.some((g) => isOf(g, day)) && spans.every((key) => good.content.has(key)))
      .map((good) => `“${good.name}”的到期日说错了：${day} 是别的产品的，它是 ${good.ends.at(-1)!} 到期`);
  });
}

/** 说已经写下了：“已经帮你记下”“已把养老理财体验周记为婉拒”“登记好了”“已改成采纳”。“点了确认就记下了”“登记了以后”不算。 */
const DONE = new RegExp([
  '(?:已经?|刚刚?)(?:都|全部?)?(?:成功|正式)?(?:[帮给替为把将从][^，。；：！？\\n]{1,16}?)?(?:标?记(?:下|录|好|上|为)|登记(?!卡)|提交|更新|改(?:记|好|成|为|过来|(?=[：，])))',
  '(?<!就|才|会|没|未|没有|[就才]算)(?:记(?:下|好|上|录)|登记|提交|改好)(?:好|完|成功)?了(?![^，。；：！？\\n]{0,12}(?:[以之]后|后(?=[，：]|$)|的话))',
].join('|'));
/** 说的是提议，或者是假设，不是写下了：“已经替你拟好一条反馈记录”“我已提交登记谢绝营销的提议”“一旦登记了”。 */
const NOT_CLAIMED = /提议|拟[好了]|^(?:一旦|如果|要是|只要|等)/;
const NOT_YET = /没有?(?:记|写|登记|提交|确认)|还没|尚未|不用|确认/;
const ONLY_AFTER = /确认(?:之)?后才/;

const OPT_OUT = '谢绝营销';
const OUTCOME = new RegExp([...new Set([...Object.values(OUTCOMES), ...Object.values(INQUIRY_ANSWERS)])].join('|'), 'g');
/** 说的是哪个活动或者哪款产品、什么答复。没有说答复的，outcome 是空的。 */
type Claim = { about: string; outcome: string | undefined };

/** 一小句话说到哪些活动和产品，各是什么答复：“养老理财体验周从婉拒改成采纳”说的是采纳。谢绝营销也算一件事。 */
function claimsIn(clause: string, { campaigns, goods }: Names): Claim[] {
  const found = [OPT_OUT, ...campaigns.map((c) => c.label), ...goods].flatMap((about) => (clause.includes(about) ? [{ about, at: clause.indexOf(about) }] : [])).sort((a, b) => a.at - b.at);
  return found.map(({ about, at }, i) =>
    ({ about, outcome: (clause.slice(at, found[i + 1]?.at).match(OUTCOME) ?? (found.length === 1 ? clause.match(OUTCOME) : null))?.at(-1) }));
}

/** 这次谈话里提交过的动作，和客户现在是不是谢绝营销。waiting 是前面几轮提议了、还没有确认的，卡片还在屏幕上。 */
export type Standing = { submitted: Submission[]; optedOut: boolean; waiting: Proposal[] };

/** 请人点卡片上的确认。“要跟网点确认”“四点八去确认”不是。 */
const ASKS_TO_CONFIRM = /(?<![网几\d零一二两三四五六七八九十])点(?:一下|击|个)?[^，。；：！？\n]{0,6}确认|确认(?:之?后|了)?才(?:会|能|算)?[^，。；：！？\n]{0,4}(?:[写记]|登记|提交|生效)/;
/** 念给客户的：引号里的，“可以这样说：”往后的。“您在手机屏幕上点确认”不是请人点卡片。 */
const SCRIPT = new RegExp(`“[^”\\n]*您[^”\\n]*”|(?<=${LEAD_IN.source}).*您.*`, 'g');
const NO_CARD = /(?:没有|不用|不必|不需要|无需)[^，。；：！？\n]{0,10}确认/;

/** 请人点确认，屏幕上却没有这张卡片的句子。说了是哪个活动的，要有那个活动的卡片；自己没有说的，看整段回复说到哪些。 */
function withoutCard(text: string, cards: Proposal[], { campaigns }: Names): string[] {
  const labelsIn = (part: string) => campaigns.map((c) => c.label).filter((label) => part.includes(label));
  // 登记谢绝营销这样的，卡片上没有活动
  const isShown = (labels: string[]) => cards.some(({ fields }) => !fields.some((f) => f.label === '活动') || labels.length === 0 || fields.some((f) => labels.includes(f.value)));
  const spoken = text.replace(SCRIPT, '');
  return spoken.split(/[。；！？\n]/).filter((sentence) => {
    if (!ASKS_TO_CONFIRM.test(sentence) || NO_CARD.test(sentence)) return false;
    const own = labelsIn(sentence);
    return !isShown(own.length > 0 ? own : labelsIn(spoken));
  });
}

/**
 * 没有写下，却说写下了；没有提议，却请人点确认；客户谢绝营销了，却还在对客户介绍活动。proposals 是这一轮刚提议的，一定还没有写下。
 * 按小句看：说到谢绝营销的，看客户的数据；说到活动的，看它最后一次提交的是不是这个答复；都没有说到的，看这次谈话有没有提交过什么。
 */
export function contradicts(text: string, { submitted, optedOut, waiting }: Standing, proposals: Proposal[], names: Names): string[] {
  // 约了下次联系的，答复就是“约时间”，填的几样里没有这三个字
  const has = ({ action, fields }: Proposal, value: string) => fields.some((f) => f.value === value) || (action === 'schedule_contact' && value === OUTCOMES.callback);
  const isTrue = ({ about, outcome }: Claim) => {
    if (about === OPT_OUT) return optedOut;
    const last = submitted.findLast((s) => has(s, about));
    return last !== undefined && (outcome === undefined ? !proposals.some((p) => has(p, about)) : has(last, outcome));
  };
  const isEarly = (sentence: string) => {
    const clauses = sentence.split(/(?<=[，：])/);
    const claims = clauses.map((c) => claimsIn(c, names));
    return clauses.some((clause, i) => {
      if (!DONE.test(clause) || NOT_CLAIMED.test(clause) || clauses.some((c, j) => j >= i && ONLY_AFTER.test(c) && claims[j]!.length === 0)) return false;
      const outcome = clause.match(OUTCOME)?.at(-1);
      // 自己没有说是哪件事的：冒号后面列着的，前面最近说到的，紧接着说的
      const after = clauses.flatMap((c, j) => (j > i && (clause.endsWith('：') || j === i + 1) && !NOT_YET.test(c) ? claims[j]! : []));
      const before = claims.slice(0, i).findLast((c) => c.length > 0) ?? [];
      const about = [claims[i]!, clause.endsWith('：') ? after : before, after].find((c) => c.length > 0);
      if (about) return !about.every((c) => isTrue(outcome === undefined ? c : { ...c, outcome: c.outcome ?? outcome }));
      return submitted.length === 0 || proposals.length > 0 || (outcome !== undefined && !submitted.some((s) => has(s, outcome)));
    });
  };
  const early = text.split(/[。；！？\n]/).filter(isEarly);
  return [
    ...early.map((sentence) => `“${sentence.trim()}”说早了，还没有写下，客户经理确认后才算`),
    ...withoutCard(text, [...proposals, ...waiting], names).map((sentence) => `“${sentence.trim()}”请人点确认，可是屏幕上没有这张卡片：要记就先调工具提议，不记就不要说确认`),
    ...(optedOut && toCustomer(text, proposals.length > 0).some((part) => introduced(part, names).length > 0) ? ['客户已经谢绝营销，不能再对客户介绍活动'] : []),
  ];
}

/** 称呼，连同前面的姓。“这位先生”“客户先生”前面那个字不是姓。 */
const TITLED = /(\p{Script=Han}?)(先生|女士|小姐|阿姨|叔叔|大爷|大妈)/gu;
const NOT_SURNAME = /[这那位问请跟和对让给向的把说是有户好您]/;
/** 编出来的称呼。客户叫什么、是男是女，模型都查不到，只能跟着客户经理叫。 */
const madeUpTitles = (text: string, heard: string): string[] => [...text.matchAll(TITLED)]
  .map(([, before, title]) => (NOT_SURNAME.test(before!) ? title! : before! + title!)).filter((name) => !heard.includes(name));

/**
 * 问题列表，没有问题就是空的。results 是发给模型的工具结果，JSON 文本；scope 说明它们是什么，写在问题里。proposing 见 toCustomer。
 * heard 是客户经理说过的话，只用来查称呼。inquiry 是客户来问，不是主动联系。
 */
export function exitCheck(text: string, results: string[], names: Names, { scope = '工具结果', proposing = false, heard = [] as string[], inquiry = false } = {}): string[] {
  if (text.trim() === '') return ['回复是空的'];
  const seen = results.join('\n');
  // “固收增强一年期限”里连成了“一年期”。名字里的二年、三年本来就算查到的，“一年”要接上“期”才认得出来
  const known = keysIn([seen, ...names.goods.filter((name) => seen.includes(name)).map((name) => `${name}期`)].join('\n'));
  const spoken = toCustomer(text, proposing, inquiry);
  return [...new Set([
    // 行首的编号不算
    ...numbersIn(arabic(text.replace(/^\s*[（(]?\d{1,2}[)）.、](?!\d)/gm, ''))).filter((n) => !known.has(n.keys[0]!)).map((n) => `数字“${n.raw}”不在${scope}里`),
    ...names.campaigns.filter(({ label }) => text.includes(label) && !seen.includes(label)).map(({ label }) => `活动“${label}”不在${scope}里`),
    ...names.products.filter(({ covers }) => !covers.some((w) => seen.includes(w)))
      .flatMap(({ words }) => words.filter((w) => text.includes(w)).map((w) => `产品“${w}”不在${scope}里`)),
    ...names.goods.filter((name) => bare(text).includes(bare(name)) && !seen.includes(name)).map((name) => `产品“${name}”不在${scope}里`),
    ...[...text.matchAll(BANNED)].map(([word]) => `“${word}”是禁语`),
    ...madeUpTitles(text, [seen, ...heard].join('\n')).map((name) => `“${name}”这个称呼没有依据，没有查到客户叫什么，只称呼“您”`),
    ...undisclosed(text, names, proposing).map(missing),
    ...misoffered(text, spoken, results, names),
    ...misdated(text, results, names),
    ...leaks(spoken, results, names, inquiry),
  ])];
}

/**
 * 推荐的依据里，快到期的存款或理财，写成能对客户说的话：“1 笔定期存款 10 天后到期”。开场时能说的客户情况只有这一样。
 * 不照抄条件的原文，不然“0 至 30 天内到期”“临期定存客户”这些内部的说法也会被念出来。
 */
export function dueFact(items: RecommendedItem[]): string | null {
  for (const { status, text, shown } of items.flatMap((i) => i.conditions)) {
    const product = /天内到期的([^（）；，]+)/.exec(text)?.[1];
    const [, count, day] = /([\d,]+ 笔)，最近一笔( [\d,]+ 天后|今天)到期/.exec(shown ?? '') ?? [];
    if (status === 'met' && product && count) return count === '1 笔' ? `1 笔${product}${day}到期` : `${count}${product}快到期，最近一笔${day}到期`;
  }
  return null;
}

/** 主动联系的电话是谁打的，是不是照约好的日子打的：约的就是今天，还是日子已经过了。从活动的名单来的，booked 是空的。 */
export type Caller = { manager: string; booked: 'today' | 'earlier' | null };
/** 约好的，开场这样说。日子过了的不能说是今天。 */
export const bookedAs = (booked: 'today' | 'earlier') => (booked === 'today' ? '上次和您约好今天再联系' : '上次和您约好了再联系');

/** “手机上办很方便”“方便的话”不是在问。 */
const ASKS_IF_FREE = /方不方便|是否方便|有没有(?:空|时间)|(?:方便|有空|有时间)[^，。；！？\n]{0,10}(?:[吗么？]|不(?!\p{Script=Han}))/u;
const THANKS_FOR_CALLING = /(?:感谢|谢谢|多谢|欢迎)[^，。；！？\n]{0,8}(?:来电|致电|打来|打(?:进|过)来)/;

/** 说了是哪位客户经理，名字对；问了方不方便；没有当成客户打进来的。 */
export function callerCheck(text: string, { manager }: Caller): string[] {
  // 名字后面接着别的字，说的就是另一个人，“林晓雯”不是“林晓”。“林晓想跟您”这样接得上的除外
  const named = new RegExp(`${RegExp.escape(manager)}(?!(?![给跟和向为想在打来今现上有的])\\p{Script=Han})`, 'u');
  return [
    ...(text.split(/[。！？\n]/).some((s) => s.includes('客户经理') && named.test(s)) ? [] : [`开场要说自己是“您的客户经理${manager}”`]),
    ...(ASKS_IF_FREE.test(text) ? [] : ['开场要问客户现在方不方便']),
    ...(THANKS_FOR_CALLING.test(text) ? ['电话是我们打过去的，不能感谢客户来电'] : []),
  ];
}

/**
 * 开场话术照着念给客户听，查得更严：数字和名字只能来自排第一的活动，和快到期的那一笔，年龄、余额这些就念不出去；
 * 活动的披露语一定要有，换了说法认不出是在介绍它也一样；没有快到期的不能说有；不能夹带给客户经理看的说明。
 * details 是写话术时另外查的，排第一的活动的内容。
 */
export function openingCheck(text: string, { items }: Recommendations, details: string[], names: Names, caller: Caller): string[] {
  const { label, benefit, disclosure } = items[0]!;
  const due = dueFact(items);
  const own = [label, benefit].reduce((rest, quoted) => rest.replaceAll(quoted, ''), text);
  return [...new Set([
    ...exitCheck(text, [JSON.stringify({ label, benefit, disclosure, due }), ...details], names, { scope: '可以念给客户的内容' }),
    // 没有“您”的那几行也是念给客户的
    ...leaks([text], details, names, false),
    ...(disclosure !== null && !discloses(text, disclosure) ? [missing({ label, disclosure })] : []),
    ...(due === null && own.includes('到期') ? ['没有查到客户有快到期的存款或理财'] : []),
    ...(/话术|备注|注：|recommend/.test(text) ? ['夹带了给客户经理看的说明，只写念给客户的话'] : []),
    ...callerCheck(text, caller),
  ])];
}
