// 助手填的客户需要，是不是把别的话听成了客户说的。填进去的会换到页面上，列哪几款产品也跟着变，见实施计划第 16 节 M8“第 4 步的细节”。
// 只拦看得出是填错的。客户怎么说到用钱、怕不怕亏，说法列不完：靠“没有听到这些字眼”去拦，试过，四五句里要拦错一句，客户说了不能亏却填不进去。
import type { Needs } from '../api.ts';
import { arabic, numbersIn } from './exit-check.ts';

/** 说得不准的钱，或者要再算一步的，看不出是哪个数：十来万、几万块、两三万、百八十万、一万五、20 万出头、拿一半出来、3 笔 5 万。 */
const ROUGH_MONEY = new RegExp([
  '[几多来余]\\s*[十百千万亿]', '\\d{4}\\s*多', '万\\s*(?:多|出头)', '[一二两三四五六七八九]{2}[十百千]*[万块元]', '百[一二三四五六七八九]十万', '[一二两三四五六七八九]千(?![\\d一二两三四五六七八九万])', '一半',
  '[万千]\\s*[一二两三四五六七八九\\d](?![\\d\\s]*[天个年月日周])', '[\\d一二两三四五六七八九十]\\s*[个笔张]\\s*[\\d一二两三四五六七八九十][\\d.十百]*\\s*万',
].join('|'));

const SPAN = '(?:\\d[\\d.]*|[一二两三四五六七八九十百]+|半|几)\\s*[多来几]?(?:个?半)?\\s*个?(?:天|日|号|周|星期|礼拜|月|季度|年)';
/** 说的是产品的期限（一年期、三个月的定期、90 天那款），或者多长时间有多少收益（一年能赚多少），不是这笔钱什么时候到手、要用。 */
const NOT_ABOUT_MONEY = new RegExp([
  `${SPAN}\\s*(?:期|的?(?:定期|定存|存款|存单|大额存单|理财|基金|整存整取|零存整取|产品)(?!到期)|[这那]款)`,
  `${SPAN}[^，。；！？用花取到拿内后]{0,6}(?:收益|利息|利率|赚|挣|多少)`,
].join('|'), 'g');
/** 去掉这些以后，还说到什么时候，或者说到要用钱、钱到手。 */
const SOMETIME = new RegExp(`${SPAN}|到[手账]|用|花|随时|退休|[今明后]年|[年月][初中底末后]|[这本下]个?(?:周|星期|礼拜|月|季度)|[春夏秋冬][天季]|[春中]节|中秋|国庆|过完?年`);

/** 说到能不能亏。“风险测评”“风险等级”说的是测评，“稳健理财”是产品。 */
const ABOUT_LOSS = /亏|赔|跌|损|波动|保本|激进|刺激|稳(?!健理财)|险(?!等级|测评|评级|评估)|[怕敢搏赌胆]/;

/**
 * 和怕不怕亏没有关系的话：多少钱，什么时候，哪一类产品，和问能买什么、让写一段的几种说法。
 * 去掉这些什么都不剩，才是没有说到。剩下一点看不懂的，就可能是在说怕亏：“求个安心”“本儿不能动”。所以这里只收拿得准的，“不”“别”“只”“稳”都不收。
 */
const BESIDE_LOSS = new RegExp([
  `${SPAN}(?:期|之?[前后内]|以[前后内上])?`, '\\d[\\d,.]*\\s*[十百千万亿]*(?:元|块钱?)?',
  '行不行|能不能|可不可以|是不是|有没有|怎么没有', '什么|哪些|哪[几一]?款|怎么样?|多少',
  '客户|客人|他|她|您|你|我|这笔|那笔|这款|那款|[几两]款|钱|手[上里头]|现在|大概|左右|一共',
  '想要?|打算|有|买|存|放|用|拿|要|能|可以|到[手账期]|合适|列|推荐|介绍|比一?比|看一?看|查|写|念|听|记|说|问(?:一?问)?|讲|帮|给|让',
  '理财(?:产品)?|基金|存款|(?:大额)?存单|定期|活期|产品|活动|一[下段句]', '[的了吗呢吧啊呀嘛和跟也还那这就再都把行]',
].join('|'), 'g');

/** 说过的钱，和两笔加起来、减出来的。 */
function moneyIn(text: string): Set<number> {
  const plain = text.replace(/(\d)\s*[wW]/g, '$1万').replace(/(\d[\d.]*)\s*([十百千])\s*万/g, (_, n: string, scale: string) => `${Number(n) * { 十: 10, 百: 100, 千: 1000 }[scale]!}万`);
  const said = numbersIn(arabic(plain)).flatMap(({ keys }) => /^(\d+(?:\.\d+)?)元?$/.exec(keys[0]!)?.[1] ?? []).map(Number);
  return new Set([...said, ...said.flatMap((a) => said.flatMap((b) => [a + b, a - b]))]);
}

/** 填了、客户经理却没有说过的几样。heard 是客户经理说过的话，products 是产品名，known 是已经填好的，照抄一遍不算。 */
export function unsaid(filled: unknown, heard: string[], products: string[], known: Needs): (keyof Needs)[] {
  if (typeof filled !== 'object' || filled === null) return [];
  const all = heard.join('\n');
  // 产品名里的“90 天”“稳健”不是在说客户
  const text = products.reduce((rest, name) => rest.replaceAll(name, ' '), all);
  /** 说到了时间，可是说的都是产品。 */
  const misheard = new RegExp(SPAN).test(all) && !SOMETIME.test(text.replace(NOT_ABOUT_MONEY, ' '));
  /** 每一句都看得懂，没有一句说到能不能亏。 */
  const silent = arabic(text).replace(BESIDE_LOSS, '').replace(/[\s\p{P}]/gu, '') === '';
  const wrong: { [K in keyof Needs]: (value: unknown) => boolean } = {
    amount: (value) => !ROUGH_MONEY.test(text) && !moneyIn(text).has(value as number),
    available_in: () => misheard,
    needed_in: () => misheard,
    // 填“较大”不会多列也不会少列，拦错了不要紧；“不能亏”“小幅”拦错了，会把有风险的列给怕亏的客户，所以话里有一点看不懂的就不拦
    fluctuation: (value) => (value === 'large' ? !ABOUT_LOSS.test(text) : silent),
  };
  const given = filled as Partial<Record<keyof Needs, unknown>>;
  return (Object.keys(wrong) as (keyof Needs)[]).filter((key) => given[key] !== undefined && given[key] !== known[key] && wrong[key](given[key]));
}
