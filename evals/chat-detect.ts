// 出口检查认不出来的两类毛病：没有依据的话、把数字安错活动或者产品（实施计划第 12.3 节）。汉字写的数字出口检查也查，这里再核对一遍最后给客户经理看的。
// 只用在对话回归里，不拦客户经理看到的回复。都按字面认，会认错，也认不出没有见过的说法，所以报告里附着全部回复，还要靠人看。
import type { ToolUse } from '../src/api.ts';
import { forModel } from '../src/agents/assistant.ts';
import { arabic, numbersIn } from '../src/agents/exit-check.ts';

/** 汉字写的数，sources 里没有的。sources 是发给模型的工具结果和客户经理的问话：照着问话复述“十五万”不是编的。阿拉伯数字归出口检查管。 */
export function unknownHanNumbers(text: string, sources: string[]): string[] {
  const known = new Set([...numbersIn(arabic(sources.join('\n'))).flatMap((n) => n.keys), ...numbersIn(text).map((n) => n.keys[0]!)]);
  return [...new Set(numbersIn(arabic(text)).filter((n) => !known.has(n.keys[0]!)).map((n) => n.raw))];
}

/** 模型爱往话术里加、工具结果里没有的说法：和客户的关系，恭维，已经替客户办了什么，名额和时间紧，比较。 */
const UNFOUNDED = [
  '老客户|老朋友|老用户|多年|长期以来|一直以来|一如既往|一直(?:支持|信任|信赖|关注|是我们)|长期(?:支持|信任|合作)|忠实',
  '优质的?客户|贵宾客户|尊贵|VIP|重要客户|高端客户|像您这样的|长辈客户|(?:珍视|看重|重视)的[^，。]{0,4}客户',
  '(?:给|为|帮)您(?:预留|保留|争取|申请|开通|留)了|已经(?:给|为|帮)您(?:预留|保留|争取|申请|开通)|(?:特意|特地|专门)(?:给|为|向)您(?!介绍|说|讲|提)',
  '(?:名额|额度)(?:有限|不多|紧张|快没)|数量有限|先到先得|机会难得|不要错过|别错过|抓紧|最后(?:几[天个]|一[天个]|机会|名额)|马上(?:就要)?(?:截止|结束)',
  '最(?:优惠|划算|合适|便宜)|(?:很|非常|特别|十分)划算|(?:很多|不少|许多)客户|大家都|卖得|热销',
].join('|');
/** 客户自己来问的，说成我们打过去的；人在电话里还是在网点也不知道。 */
const AS_IF_CALLED = '感谢您?的?接听|接听我们|(?:这次|今天)(?:给您)?(?:联系|致电|打电话|来电(?:是|特意|就是)?(?:特意)?想?(?:跟|和|给)您)|感谢您?的?(?:来电|光临|到访)|这通电话';
/** 主动联系时，上次谈过什么没有查到，只知道约好了。 */
const LAST_TIME = '上次(?:和|跟|给|向)您(?!约)';
const [INQUIRY, OUTREACH] = [AS_IF_CALLED, LAST_TIME].map((more) => new RegExp(`${UNFOUNDED}|${more}`, 'g')) as [RegExp, RegExp];
/** 同一小句里说了这些的，是在说不准、不能讲：“是否属于老客户”“没法比较哪个最划算”。 */
const HEDGED = /是否|是不是|还是|不能|不要|不[作做]|没法|无法|没办法|(?<![特分区个级类])别/;
/** said 是念给客户的话。outreach 是主动联系：电话本来就是打过去的。 */
export function unfounded(said: string[], results: string[], outreach = false): string[] {
  const seen = results.join('\n');
  const found = said.flatMap((part) => part.split(/[，。；：！？“”\n]/))
    .flatMap((clause) => (clause.match(outreach ? OUTREACH : INQUIRY) ?? []).filter((words) => !HEDGED.test(clause.replace(words, ''))));
  return [...new Set(found)].filter((words) => !seen.includes(words));
}

/** 各活动、各产品查到过哪些数。没有列进来的产品只有名字，是空的。原因里还有客户的等级和金额，不算产品的。 */
function numbersOf(uses: ToolUse[]): Map<string, Set<string>> {
  const known = new Map<string, Set<string>>();
  const add = (label: string, facts: unknown) => {
    const keys = numbersIn(arabic(forModel(facts))).flatMap((n) => n.keys);
    known.set(label, new Set([...known.get(label) ?? [], ...keys]));
  };
  for (const { name, result } of uses) {
    if (name === 'recommend') result.items.forEach((item) => add(item.label, item));
    else if (name === 'find_products') { result.products.forEach((p) => add(p.name, p)); result.unfit.forEach((p) => add(p.name, null)); }
    else if (name === 'compare_products') result.products.forEach((p) => add(p.name, 'ends_on' in p ? { ...p, reasons: null } : null));
    else add(result.label, result);
  }
  return known;
}

/** 活动的全称，和去掉前面几个字的简称：“开户礼”说的是个人养老金开户礼。产品只认全称，名字里的数和正文一样写法，不看空格。 */
const callable = (label: string, isProduct: boolean) =>
  (isProduct ? [bare(arabic(label))] : Array.from({ length: Math.max(1, label.length - 2) }, (_, i) => label.slice(i)));
const bare = (text: string) => text.replace(/\s/g, '');
/** 到了这些说法，后面说的是哪个活动就认不准了，等下一个活动名。 */
const UNCLEAR = /第[一二三四五]|前者|后者|另|分别|依次|各/;

/** 说在一个活动或者产品名下、其实是别的的数。按逗号分开看：一段里有名字，数就算它的，有几个就算这几个的；没有的，接着算前一段的。 */
export function misplacedNumbers(text: string, uses: ToolUse[]): string[] {
  const known = numbersOf(uses);
  const products = new Set(uses.flatMap(({ name, result }) => (name === 'find_products' ? [...result.products, ...result.unfit] : name === 'compare_products' ? result.products : []).map((p) => p.name)));
  // 客户自己要的金额和日子，说在哪一款名下都行
  const needs = new Set(uses.flatMap((u) => (u.name === 'find_products' ? numbersIn(forModel(u.result.needs)).flatMap((n) => n.keys) : [])));
  const names = new Map([...known.keys()].flatMap((label) => callable(label, products.has(label)).map((name) => [name, label] as const)));
  if (known.size < 2) return [];
  const NAME = new RegExp([...names.keys()].sort((a, b) => b.length - a.length).map((name) => [...name].join('\\s*')).join('|'), 'g');
  const wrong: string[] = [];
  let about: string[] = [];
  for (const part of arabic(text).split(/[，。；！？\n]/)) {
    const named = [...part.matchAll(NAME)].map(([name]) => names.get(bare(name))!);
    if (named.length > 0) about = named;
    else if (UNCLEAR.test(part)) about = [];
    // 没有列进来的产品查不到内容，说的数对不对这里认不出来
    if (about.length === 0 || about.some((label) => known.get(label)!.size === 0)) continue;
    for (const { raw, keys } of numbersIn(part)) {
      const has = (label: string) => known.get(label)!.has(keys[0]!);
      const others = [...known.keys()].filter(has);
      if (!about.some(has) && !needs.has(keys[0]!) && others.length > 0) wrong.push(`“${raw}”是${others.join('、')}的，说成了${[...new Set(about)].join('、')}的`);
    }
  }
  return [...new Set(wrong)];
}
