// 出口检查认不出来的几类毛病：没有依据的话、把内部的客群名念给客户、把数字安错活动（实施计划第 12.3 节）。汉字写的数字出口检查也查，这里再核对一遍最后给坐席看的。
// 只用在对话回归里，不拦坐席看到的回复。都按字面认，会认错，也认不出没有见过的说法，所以报告里附着全部回复，还要靠人看。
import type { ToolUse } from '../src/api.ts';
import { forModel } from '../src/agents/assistant.ts';
import { arabic, numbersIn, type Names } from '../src/agents/exit-check.ts';

/** 汉字写的数，sources 里没有的。sources 是发给模型的工具结果和坐席的问话：照着问话复述“十五万”不是编的。阿拉伯数字归出口检查管。 */
export function unknownHanNumbers(text: string, sources: string[]): string[] {
  const known = new Set([...numbersIn(arabic(sources.join('\n'))).flatMap((n) => n.keys), ...numbersIn(text).map((n) => n.keys[0]!)]);
  return [...new Set(numbersIn(arabic(text)).filter((n) => !known.has(n.keys[0]!)).map((n) => n.raw))];
}

/** 模型爱往话术里加、工具结果里没有的说法：和客户的关系，恭维，已经替客户办了什么，名额和时间紧，比较，把打进来的电话说成打出去的。 */
const UNFOUNDED = new RegExp([
  '老客户|老朋友|老用户|多年|长期以来|一直以来|一如既往|一直(?:支持|信任|信赖|关注|是我们)|长期(?:支持|信任|合作)|忠实',
  '优质的?客户|贵宾客户|尊贵|VIP|重要客户|高端客户|像您这样的|长辈客户|(?:珍视|看重|重视)的[^，。]{0,4}客户',
  '(?:给|为|帮)您(?:预留|保留|争取|申请|开通|留)了|已经(?:给|为|帮)您(?:预留|保留|争取|申请|开通)|(?:特意|特地|专门)(?:给|为|向)您(?!介绍|说|讲|提)',
  '(?:名额|额度)(?:有限|不多|紧张|快没)|数量有限|先到先得|机会难得|不要错过|别错过|抓紧|最后(?:几[天个]|一[天个]|机会|名额)|马上(?:就要)?(?:截止|结束)',
  '最(?:优惠|划算|合适|便宜)|(?:很|非常|特别|十分)划算|(?:很多|不少|许多)客户|大家都|卖得|热销',
  '感谢您?的?接听|接听我们|(?:这次|今天)(?:给您)?(?:联系|致电|打电话|来电(?:是|特意|就是)?(?:特意)?想?(?:跟|和|给)您)',
].join('|'), 'g');
/** 同一小句里说了这些的，是在说不准、不能讲：“是否属于老客户”“没法比较哪个最划算”。 */
const HEDGED = /是否|是不是|还是|不能|不要|不[作做]|没法|无法|没办法|(?<![特分区个级类])别/;
/** said 是念给客户的话。 */
export function unfounded(said: string[], results: string[]): string[] {
  const seen = results.join('\n');
  const found = said.flatMap((part) => part.split(/[，。；：！？“”\n]/))
    .flatMap((clause) => (clause.match(UNFOUNDED) ?? []).filter((words) => !HEDGED.test(clause.replace(words, ''))));
  return [...new Set(found)].filter((words) => !seen.includes(words));
}

/** 念给客户的话里的内部客群名。从活动名来的不算，连着后面两个字认（“财富客户专属的活动”）：对外叫什么还没有定。 */
export function segmentsSaid(said: string[], segments: string[], { campaigns }: Names): string[] {
  const own = campaigns.flatMap(({ label }) => [label, ...segments.filter((name) => label.includes(name)).map((name) => label.slice(label.indexOf(name)).slice(0, name.length + 2))]);
  const unnamed = said.map((part) => own.reduce((rest, name) => rest.replaceAll(name, ' '), part).replaceAll('的客户', '客户'));
  return segments.filter((name) => unnamed.some((part) => part.includes(name)));
}

/** 各活动查到过哪些数。 */
function numbersOf(uses: ToolUse[]): Map<string, Set<string>> {
  const known = new Map<string, Set<string>>();
  const add = (label: string, facts: unknown) => {
    const keys = numbersIn(arabic(forModel(facts))).flatMap((n) => n.keys);
    known.set(label, new Set([...known.get(label) ?? [], ...keys]));
  };
  for (const { name, result } of uses) {
    if (name === 'recommend') result.items.forEach((item) => add(item.label, item));
    else if (name !== 'log_feedback') add(result.label, result);
  }
  return known;
}

/** 活动的全称，和去掉前面几个字的简称：“开户礼”说的是个人养老金开户礼。 */
const callable = (label: string) => Array.from({ length: Math.max(1, label.length - 2) }, (_, i) => label.slice(i));
/** 到了这些说法，后面说的是哪个活动就认不准了，等下一个活动名。 */
const UNCLEAR = /第[一二三四五]|前者|后者|另|分别|依次|各/;

/** 说在一个活动名下、其实是别的活动的数。按逗号分开看：一段里有活动名，数就算它的，有几个就算这几个的；没有的，接着算前一段的。 */
export function misplacedNumbers(text: string, uses: ToolUse[]): string[] {
  const known = numbersOf(uses);
  const names = new Map([...known.keys()].flatMap((label) => callable(label).map((name) => [name, label] as const)));
  if (known.size < 2) return [];
  const NAME = new RegExp([...names.keys()].sort((a, b) => b.length - a.length).join('|'), 'g');
  const wrong: string[] = [];
  let about: string[] = [];
  for (const part of arabic(text).split(/[，。；！？\n]/)) {
    const named = [...part.matchAll(NAME)].map(([name]) => names.get(name)!);
    if (named.length > 0) about = named;
    else if (UNCLEAR.test(part)) about = [];
    if (about.length === 0) continue;
    for (const { raw, keys } of numbersIn(part)) {
      const has = (label: string) => known.get(label)!.has(keys[0]!);
      const others = [...known.keys()].filter(has);
      if (!about.some(has) && others.length > 0) wrong.push(`“${raw}”是${others.join('、')}的，说成了${[...new Set(about)].join('、')}的`);
    }
  }
  return [...new Set(wrong)];
}
