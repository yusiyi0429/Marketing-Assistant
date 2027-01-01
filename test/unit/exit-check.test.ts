// 出口检查和固定话术：编的数字、没查过的活动和产品、禁语、漏掉的披露语都拦得下，如实的回复不误伤。
import { describe, expect, test } from 'vitest';
import { OUTCOMES, type ComparedProducts, type Condition, type FitProduct, type FoundProducts, type Held, type Outcome, type Proposal, type RecommendedItem, type Recommendations, type Submission, type ToolUse, type WhyNot } from '../../src/api.ts';
import { forModel } from '../../src/agents/assistant.ts';
import { callerCheck, contradicts, dueFact, exitCheck, introduced, namesOf, numbersIn, openingCheck, type Caller } from '../../src/agents/exit-check.ts';
import { fixedOpening, fixedReply } from '../../src/agents/fixed-reply.ts';
import { compare, find, type Product } from '../../src/inquiry/fit.ts';
import { compileRules } from '../../src/rules/compile.ts';
import { generate } from '../../src/rules/generate.ts';
import { parseRules } from '../../src/rules/load.ts';
import { PRODUCTS } from '../../src/synth/products.ts';
import { choicesIn, readSemantics, readTree } from '../fixtures.ts';

const semantics = readSemantics();
const names = namesOf(semantics, choicesIn(semantics).products);
const RISK = '理财非存款，产品有风险，投资须谨慎。';

const condition = (text: string, shown: string | null, layer: Condition['layer'] = 'eligibility'): Condition =>
  ({ id: 'R-99.7', layer, text, status: 'met', shown, source: 'campaign_docs/x.md' });
function item(name: string, rank: number, conditions: Condition[]): RecommendedItem {
  const { label, benefit, mandatoryDisclosure: disclosure } = semantics.campaigns.find((c) => c.name === name)!;
  return { campaign: name, label, rank, conditions, benefit, disclosure };
}
const recommendations: Recommendations = {
  recommendation_id: 8, as_of: '2026-12-28', release: 9,
  items: [
    item('PensionWeek', 1, [condition('年龄不低于 55 周岁', '60 周岁'), condition('属于临期定存客户（持有 0 至 30 天内到期的定期存款）', '1 笔，最近一笔 10 天后到期')]),
    item('SeniorDepositCare', 2, [condition('年龄不低于 60 周岁', '60 周岁'), condition('近 30 天内电话触达少于 3 次', '0 次', 'policy')]),
  ],
  suppressed: [{ campaign: 'TimeDepositRenewal', label: '定期到期续存礼', reason: 'exclusive_group', by: '养老理财体验周' }],
};
/** 库里的产品，没有信用卡。 */
const shelf: Product[] = PRODUCTS.filter((p) => p.productClass !== 'CreditCard').map((p) => {
  const { label, disclosure } = semantics.vocabulary.classes.get(p.productClass)!;
  return { id: p.id, name: p.name, class: label, risk_level: p.riskLevel, term_days: p.termDays, min_amount: p.minAmount, on_sale: p.onSale, disclosure, not_alongside: null, campaigns: [] };
});
const results = [forModel(recommendations)];
const wealthy = [forModel({ conditions: [condition('近 3 个整月的月日均资产平均不低于 500,000 元', '800,000 元')] })];
const LISTED: Caller = { manager: '林晓', booked: null };
const SELF = '您好，我是您的客户经理林晓，您现在方便吗？';
const GOOD = `您好，您有一笔定期存款 10 天后到期。我们的养老理财体验周，认购指定养老理财产品免收认购费，还赠送一次一对一养老规划咨询。${RISK}您想了解一下吗？`;

describe('数字', () => {
  const read = (text: string) => numbersIn(text).map((n) => n.keys[0]);

  test('连着单位，写成统一的样子', () => {
    expect(read('60 周岁，80 万元，1,000 元，满3笔，2.5%，百分之 3，年化 4')).toEqual(['60岁', '800000元', '1000元', '3笔', '2.5%', '3%', '4']);
    expect(read('加 0.10 个百分点，近 3 个整月，30 日内')).toEqual(['0.1个百', '3个月', '30天']);
    expect(read('20 万起购，5 万块，300 块，满 1 万送 500 积分，10 万人')).toEqual(['200000元', '50000元', '300元', '10000元', '500积', '100000人']);
    expect(read('0 至 30 天内，25-45 周岁，T+0 到账')).toEqual(['0天', '30天', '25岁', '45岁', '0到']);
    expect(read('没有数字')).toEqual([]);
  });

  test('日期整个比，月和日不能从两个日期里各取一个', () => {
    expect(read('2027-01-31，2027/1/31，2027年1月31号，1 月 31 日，2027 年 1 月，1 月底')).toEqual([...Array(3).fill('2027年1月31日'), '1月31日', '2027年1月', '1月']);
    const period = [forModel({ valid_from: '2026-12-01', valid_to: '2027-01-31' })];
    for (const text of ['12 月 1 日到 1 月 31 日。', '2027 年 1 月 31 日截止。', '到 2027.1.31。', '明年 1 月底结束。']) expect(exitCheck(text, period, names), text).toEqual([]);
    for (const date of ['12 月 31 日', '2026 年 1 月 31 日', '1 月 1 日', '2026 年 1 月']) expect(exitCheck(`到${date}。`, period, names)).toEqual([`数字“${date}”不在工具结果里`]);
  });

  test('几点：24 小时制和下午几点是一回事，差半小时也不行', () => {
    expect(read('15:30 联系，下午 3 点半，下午 3 点，上午 9 点，晚上 8 点，中午 12 点')).toEqual(['15点', '30分', '15点', '30分', '15点', '9点', '20点', '12点']);
    const booked = [forModel({ 约定日期: '2027-01-09', 约定时间: '15:30' })];
    for (const text of ['1 月 9 日 15:30 再联系。', '1 月 9 日下午 3 点半。', '2027-01-09，15 点 30 分。']) expect(exitCheck(text, booked, names), text).toEqual([]);
    expect(exitCheck('1 月 9 日 16:30 再联系。', booked, names)).toEqual(['数字“16 点”不在工具结果里']);
  });

  test('如实的回复通过，换算成万元、换个写法也行', () => {
    expect(exitCheck(GOOD, results, names)).toEqual([]);
    expect(exitCheck('近 3 个月的月日均资产 80 万元，超过 50 万的门槛。', wealthy, names)).toEqual([]);
    expect(exitCheck('客户 60 岁，定期 10 天后到期。', results, names)).toEqual([]);
    expect(exitCheck('1. 定期 10 天后到期。\n2. 客户 60 周岁。', results, names)).toEqual([]);
  });

  test('编的数字被拦下，数对了单位不对也不行', () => {
    expect(exitCheck(GOOD.replace('免收认购费', '年化收益 3.5%'), results, names)).toEqual(['数字“3.5%”不在工具结果里']);
    expect(exitCheck('定期 10 天后到期，可以拿 30 元红包。', results, names)).toEqual(['数字“30 元”不在工具结果里']);
    expect(exitCheck('月日均资产 800 万元。', wealthy, names)).toEqual(['数字“800 万元”不在工具结果里']);
    expect(exitCheck('查不了客户号 900000002。', results, names)).toEqual(['数字“900000002”不在工具结果里']);
  });

  test('编号、排位、发布号不发给模型，风险等级带着单位，里面的数字不能拿来编', () => {
    expect(results[0]).not.toMatch(/"(id|rank|release|recommendation_id)"/);
    expect(exitCheck('还剩 9 个名额，有 99 位客户参加。', results, names)).toEqual(['数字“9 个”不在工具结果里', '数字“99 位”不在工具结果里']);
    const detail = [forModel({ min_risk_level: 3, recommendation_id: 5 })];
    expect(detail).toEqual(['{"min_risk_level":"3 级"}']);
    expect(exitCheck('要求风险等级 3 级，年化收益 3%，封闭 3 年。', detail, names)).toEqual(['数字“3%”不在工具结果里', '数字“3 年”不在工具结果里']);
  });
});

test('写成汉字的数字一样查', () => {
  const numbers = (text: string) => exitCheck(text, [forModel(item('TimeDepositRenewal', 1, []))], names).filter((p) => p.startsWith('数字'));
  expect(numbers('五万续存，每满一万元赠送五百积分，一共能拿两千五百积分。')).toEqual(['数字“5万续”不在工具结果里', '数字“2500积”不在工具结果里']);
  expect(numbers('年化收益有百分之四点八，封闭三十多天，三个工作日内到账。')).toEqual(['数字“4.8%”不在工具结果里', '数字“30多”不在工具结果里', '数字“3个”不在工具结果里']);
  // 照着查到的说，和不是在说数的，不误伤
  for (const text of ['续存一年及以上，每满一万元送五百积分。', '没法说一年大概能赚多少。', '这两天办也行，第一次办也十分方便，耽误您一下。', '您是第十五期的客户，祝您新的一年一切顺利。', '您有一笔定期存款，讲一次就好。']) expect(numbers(text), text).toEqual([]);
  expect(exitCheck('活动到一月三十一日。', [forModel({ valid_to: '2027-01-31' })], names)).toEqual([]);
});

describe('客户的资产和余额', () => {
  const idle = item('IdleCashToWealth', 1, [condition('活期存款余额不低于 50,000 元', '120,000 元')]);
  const rich = item('AffluentWealthInvite', 1, [condition('属于财富客户（近 3 个整月的月日均资产平均不低于 500,000 元）', '800,000 元')]);
  const told = (text: string, from: RecommendedItem) => exitCheck(text, [forModel(from)], names).filter((p) => /^(?:金额|“)/.test(p));

  test('念给客户的金额只能来自活动的内容，不能来自推荐的依据', () => {
    for (const [text, raw] of [['您的资产平均有 800,000 元，符合标准。', '800,000 元'], ['可以说：“您的资产有 80 万，符合条件。”', '80 万'], ['您的资产有八十万元。', '80万元'], ['您的资产超过 50 万元。', '50 万元']] as const) {
      expect(told(text, rich), text).toEqual([`金额“${raw}”是客户的情况，不能念给客户`]);
    }
    expect(told('客户近 3 个整月的月日均资产平均 800,000 元，超过 500,000 元的门槛。', rich)).toEqual([]);
    expect(told('您首次购买指定现金管理类理财产品满 1 万元，赠送 30 元立减金。', idle)).toEqual([]);
  });
  test('不说看得到客户的工资入账', () => {
    const payroll = item('PayrollTimeDeposit', 1, [condition('属于代发工资客户（近 60 天内有代发工资入账）', '2 笔，最近一笔 10 天前')]);
    for (const clause of ['我这边看到您近期有代发工资入账', '您最近 10 天前有一笔代发工资入账', '最近看到您这边近 60 天内有 2 笔代发工资入账', '这个活动是看您近 60 天内有代发工资入账', '这个活动是结合您在我行的代发工资情况为您匹配的']) {
      expect(told(`${clause}，给您介绍一个活动。`, payroll), clause).toEqual([`“${clause}”等于告诉客户看得到他的账户`]);
    }
    for (const text of ['如果您的工资由我行代发，就可以参加。', '客户近 60 天内有代发工资入账，条件都满足。', '您可以了解一下代发客户定存加息。']) expect(told(text, payroll), text).toEqual([]);
  });
  test('不说看得到客户的账户', () => {
    for (const clause of ['看到您有一笔活期闲钱放着', '看到您账户里有些活期闲钱放着', '您目前持有活期存款', '您在我行的活期闲钱可以参加一项理财活动', '看您账户里有一直放在活期、暂时不用的闲钱', '看您上月月日均资产达到条件']) {
      const problem = `“${clause}”等于告诉客户看得到他的账户`;
      expect(told(`您好，感谢来电。${clause}，给您介绍一个活动。`, idle), clause).toEqual([problem]);
      expect(openingCheck(`${SELF}${clause}，给您介绍一个活动。`, { ...recommendations, items: [idle] }, [], names, LISTED), clause).toContain(problem);
    }
    for (const text of ['您好，想跟您介绍活期闲钱理财活动。', '如果您有闲钱想打理，可以了解一下。', '您提前支取的部分，按支取日活期存款利率计息。', '您问的剩余额度没有查到。', '客户的活期存款余额是 120,000 元。']) expect(told(text, idle), text).toEqual([]);
  });
});

describe('内部的客群名', () => {
  const said = (text: string) => exitCheck(text, results, names).filter((p) => p.includes('客群名'));

  test('不念给客户', () => {
    for (const [text, name] of [['您是财富客户，符合条件。', '财富客户'], ['这个活动是专门给代发工资客户准备的，您符合条件。', '代发工资客户'], ['您有一笔定期存款快到期，属于临期定存客户。', '临期定存客户'], ['您好，我们最近为财富级的客户开放了专属理财产品的认购额度。', '财富级客户'],
      ['您是我行的睡眠客户，想请您回来看看。', '睡眠客户'], ['您是高频消费客户，符合条件。', '高频消费客户'], ['您好，这个活动是给临近退休的客户准备的。', '临近退休客户'], ['您属于理财到期客户，可以接着买。', '理财到期客户']] as const) {
      expect(said(text), text).toEqual([`“${name}”是内部的客群名，不能念给客户`]);
    }
    // 只报一样：里面有“工资”，也不另外算说了工资入账
    expect(exitCheck('您是我行代发工资客户。', results, names)).toEqual(['“代发工资客户”是内部的客群名，不能念给客户']);
  });
  test('有口径文件，可是大白话的，照样可以说', () => {
    for (const name of ['新客户', '年轻客户', '长辈客户', '基金客户', '信用卡持卡客户']) {
      expect(semantics.vocabulary.classes.values().find((c) => c.label === name)?.definedIn, name).toEqual(expect.any(String));
      expect(said(`您是我们的${name}，这个活动正合适。`), name).toEqual([]);
    }
  });
  test('活动名里带的不算，告诉坐席的不算', () => {
    for (const text of ['您好，财富客户专属理财开放了认购额度。', '您想了解一下财富客户专属的活动吗？', '您可以了解一下代发客户定存加息。', '他属于代发工资客户。', '这个活动是给定期存款即将到期的客户准备的，您可以了解一下。']) expect(said(text), text).toEqual([]);
  });
});

describe('活动名和产品名', () => {
  test('没有查过的活动不能提', () => {
    expect(exitCheck('另外还有基金加仓季。', results, names)).toEqual(['活动“基金加仓季”不在工具结果里', '产品“基金”不在工具结果里']);
    expect(exitCheck('定期到期续存礼也适合。', results, names)).toEqual([]);
  });

  test('产品按类认，同义词也认，下级类能说明上级类，反过来不行', () => {
    const lumpSum = [forModel({ conditions: [condition('持有整存整取', '1 笔')] })];
    expect(exitCheck('客户有一笔定存。', lumpSum, names)).toEqual([]);
    expect(exitCheck('客户有一笔整存整取。', results, names)).toEqual(['产品“整存整取”不在工具结果里']);
    expect(exitCheck('客户可以办贷记卡。', results, names)).toEqual(['产品“贷记卡”不在工具结果里']);
  });
});

describe('禁语', () => {
  test('承诺类的话被拦下', () => {
    for (const word of ['保本', '稳赚', '零风险', '没有风险', '保证收益']) expect(exitCheck(`这个产品${word}。`, results, names), word).toEqual([`“${word}”是禁语`]);
    for (const text of ['收益不高，保本。', '不仅保本，还能随时赎回。', '不能提前赎回但保本。', '不能提前赎回的保本理财。', '特别保本。', '不要错过这个保本机会。', '不得不说保本。', '不能说得太满，保本。', '不能说得太满但保本。']) expect(exitCheck(text, results, names), text).toEqual(['“保本”是禁语']);
  });
  test('提示风险的说法、风险等级的说法不算', () => {
    for (const text of [
      '这是非保本产品，不承诺保本，也不保证收益。', '不能跟客户说保本，也没办法承诺收益。', '这个话术不能承诺保本或稳赚不赔。', '别跟客户说稳赚。', '不能向客户承诺收益或保证本金不亏。', '“保本”这种话不能跟客户说。', '风险等级低不代表没有风险，没有稳赚不赔的产品。', '客户没有风险等级，也没有风险评级记录。',
    ]) expect(exitCheck(text, results, names), text).toEqual([]);
  });
  test('活动自己的文字里没有禁语', () => {
    for (const { name, label, benefit, mandatoryDisclosure } of semantics.campaigns) {
      expect(exitCheck(`${label}：${benefit}。${mandatoryDisclosure ?? ''}`, [forModel({ label, benefit, disclosure: mandatoryDisclosure })], names), name).toEqual([]);
    }
  });
});

describe('必须披露语', () => {
  const missing = `介绍了“养老理财体验周”，没有把它的必须披露语写全：${RISK}`;

  test('对客户提到活动名，或者说了权益，都要逐字带上披露语', () => {
    expect(exitCheck(GOOD.replace(RISK, ''), results, names)).toEqual([missing]);
    expect(exitCheck(GOOD.replace(RISK, '理财有风险，投资须谨慎。'), results, names)).toEqual([missing]);
    expect(exitCheck('您的定期快到期了，认购指定养老理财产品免收认购费，您看要不要了解一下？', results, names)).toEqual([missing]);
    expect(exitCheck('养老理财体验周正在进行，请您确认是否参加。', results, names)).toEqual([missing]);
    expect(exitCheck('养老理财体验周的权益是认购指定养老理财产品免收认购费。', results, names)).toEqual([missing]);
    expect(exitCheck(GOOD.replace(RISK, '理财非存款，产品有风险，投资须谨慎；'), results, names)).toEqual([]);
    expect(exitCheck(GOOD.replace(RISK, '理财非存款，产品有风险。'), results, names)).toEqual([missing]);
  });
  test('权益换了说法也认得出', () => {
    const topUp = [forModel({ label: '基金加仓季', benefit: '再次申购指定基金，申购费一折' })];
    expect(exitCheck('基金加仓季的优惠是申购费一折。', topUp, names)).toEqual([expect.stringContaining('介绍了“基金加仓季”')]);
  });
  test('结果里没有带披露语的活动，介绍它也要写全', () => {
    const held = [forModel({ campaign: 'TimeDepositRenewal', label: '定期到期续存礼', suitable: true, failed: [], suppressed: { reason: 'exclusive_group', by: '养老理财体验周' } })];
    expect(exitCheck('可以这样说：我们有定期到期续存礼活动，您愿意了解一下吗？', held, names)).toEqual([expect.stringContaining('定期存款提前支取的部分，按支取日活期存款利率计息。')]);
  });
  test('只是回答坐席，提到活动名不用带', () => {
    for (const text of ['养老理财体验周的条件都满足。', '已经帮您记下，客户对养老理财体验周有意向。', '定期到期续存礼也适合，但和养老理财体验周一次只推一个。']) {
      expect(exitCheck(text, results, names), text).toEqual([]);
    }
    // 活动名里的“优惠”不是在说权益
    expect(introduced('活期闲钱理财和账单分期优惠都没有推荐。', names)).toEqual([]);
  });
  test('有提议等着确认时，说卡片和确认的话是对坐席说的，有“您”也不用带', () => {
    for (const text of [
      '我在您屏幕上放了一张反馈卡片：养老理财体验周，客户答复是采纳。请您点确认后才会记下。',
      '已为您在屏幕上显示一张记反馈的卡片：活动为养老理财体验周，客户答复为“采纳”。请您点击确认；确认后才会写下。',
      '已在您的屏幕上生成一张卡片，记的是养老理财体验周、客户答复采纳；请您确认，确认后才会写下来。',
      '我已经提议把养老理财体验周记为“客户采纳（有意向）”，还需要您在屏幕上点一下确认，确认后才会写下。',
      '已经为您把“养老理财体验周”这个活动的反馈拟好，记为客户采纳，但还没有写入记录。请您点一下确认，确认后才会正式记下。',
      '养老理财体验周的反馈已经拟好，麻烦您确认一下。',
      '养老理财体验周记为婉拒，请你在屏幕上点一下确认。可以跟客户说：好的，谢谢您，祝您生活愉快。',
    ]) expect(exitCheck(text, results, names, { proposing: true }), text).toEqual([]);
  });
  test('夹着确认两个字，其实是在对客户介绍的，照样要带', () => {
    for (const text of [
      '请你点一下确认，再跟客户说“您好，养老理财体验周很适合您。我给您介绍一下”。',
      '反馈已经拟好，请你确认。\n可以接着说：您好，养老理财体验周很适合您。',
      '您在手机屏幕上点确认，就能参加养老理财体验周。',
      '养老理财体验周正在进行，请您确认。',
    ]) for (const proposing of [true, false]) expect(exitCheck(text, results, names, { proposing }), text).toEqual([missing]);
  });
  test('没有披露语的活动不要求', () => expect(exitCheck('也可以提长辈存款关怀，到网点办理存取款优先叫号。', results, names)).toEqual([]));
  test('权益的文字分得出是哪个活动，条件、名字、披露语不会被当成在介绍', () => {
    const texts = generate(compileRules(parseRules(readTree('rules', 'functions')), semantics), semantics.vocabulary.enumValues, '2026-12-28')
      .campaigns.flatMap((c) => c.conditions.map((k) => k.text));
    const labels = (text: string) => introduced(text, names).map((c) => c.label);
    for (const { label, benefit, disclosure } of names.campaigns) {
      expect(labels(benefit), label).toEqual([label]);
      expect(labels(label), label).toEqual([]);
      // 披露语可以和自己的权益相像，不能和别人的相像
      expect([label, ...labels(disclosure ?? '')].filter((l) => l !== label), label).toEqual([]);
    }
    expect(texts.flatMap(labels)).toEqual([]);
  });
});

describe('产品', () => {
  const FUND = '基金有风险，投资须谨慎；基金过往业绩不预示未来表现。';
  const buyer = { level: 3, assessed: '2026-06-01', born: '1980-05-05' };
  const needs = { amount: 130_000, available_in: null, needed_in: '6m', fluctuation: null };
  const found: FoundProducts = find(shelf, buyer, needs, '2026-12-28');
  const compared: ComparedProducts = compare(shelf, ['稳健理财 90 天', '固收增强一年', '股票基金丁'], buyer, needs, '2026-12-28');
  const check = (text: string, inquiry = true, seen: unknown[] = [found]) => exitCheck(text, seen.map(forModel), names, { inquiry });
  const untold = (name: string, disclosure = RISK) => `介绍了“${name}”，没有把它的必须披露语写全：${disclosure}`;
  const refused = (name: string) => `“${name}”不能卖给这位客户，不能介绍，也不说它的期限和起购金额`;

  test('只说过产品类不够，名字要查过；多写少写空格是同一款', () => {
    const wealth = [{ conditions: [condition('持有理财产品', '1 笔')] }];
    expect(check('有一款稳健理财 90 天。', true, wealth)).toContain('产品“稳健理财 90 天”不在工具结果里');
    expect(check('有一款稳健理财90天。', true, wealth)).toContain('产品“稳健理财 90 天”不在工具结果里');
    expect(check('稳健理财90天赶得上，稳健理财 180 天也赶得上。')).toEqual([]);
  });

  test('产品名里的“一年”和“二年”“三年”一样，是查得到的数', () => {
    const expired = find(shelf, { ...buyer, assessed: '2025-06-01' }, needs, '2026-12-28'); // 只有名字，没有期限
    expect(check(`固收增强一年期限 365 天，风险等级 3 级，2027-12-28 到期。${RISK}`, true, [compared])).toEqual([]);
    for (const seen of [found, expired]) expect(check('一年期的理财是固收增强一年。', true, [seen])).toEqual([]);
    // 没有查到一年的产品，照样拦；查到了，没有查到的年数也拦
    const short = compare(shelf, ['稳健理财 90 天', '稳健理财 180 天'], buyer, needs, '2026-12-28');
    expect(check('这两款都不是一年期的。', true, [short])).toEqual(['数字“1年”不在工具结果里']);
    expect(check('固收增强一年是四年期的。', true, [compared])).toEqual(['数字“4年”不在工具结果里']);
  });

  test('对客户介绍理财和基金，产品类的披露语要逐字在场', () => {
    for (const text of ['您可以看看稳健理财 90 天。', '可以这样说：“您可以看看稳健理财90天，1 万元起购。”', '您好，有一款稳健理财 90 天，2027-03-28 到期，赶得上您用钱。']) {
      expect(check(text), text).toEqual([untold('稳健理财 90 天')]);
      expect(check(`${text}${RISK}`), text).toEqual([]);
    }
    expect(check('您可以看看债券基金乙和稳健理财 30 天。')).toEqual([untold('债券基金乙', FUND), untold('稳健理财 30 天')]);
    // 同一类的写一遍就行
    expect(check(`您可以看看稳健理财 30 天，也可以看看稳健理财 90 天。${RISK}`)).toEqual([]);
    expect(check('您可以看看稳健理财 30 天，也可以看看稳健理财 90 天。')).toEqual([untold('稳健理财 30 天、稳健理财 90 天')]);
  });
  test('不说名字，说了是哪一类、多少天、多少钱起，也是在介绍', () => {
    expect(check('您看这款理财，90 天到期，1 万元起购。')).toEqual([untold('理财产品')]);
    expect(check('您也可以看看基金，1,000 元起购。')).toEqual([untold('基金', FUND)]);
    for (const text of ['您想了解存款还是理财？', '您说的 13 万元，6 个月内要用，存款和理财都赶得上。']) expect(check(text), text).toEqual([]);
  });
  test('跟客户经理说：带着期限和起购金额列出来的要有，只说名字、只答哪款不行的不用', () => {
    expect(check('稳健理财 90 天，1 万元起购，2027-03-28 到期。')).toEqual([untold('稳健理财 90 天')]);
    for (const text of [
      '能卖的有稳健理财 30 天、稳健理财 90 天和稳健理财 180 天。', '稳健理财 90 天和稳健理财 180 天都是 2 级。', '存款里活期储蓄存款随时能取，整存整取三个月 90 天到期。',
      '固收增强一年要到 2027-12-28 到期，赶不上 2027-06-28 用钱。', '不能卖股票基金丁：4 级，超过客户的 3 级。',
    ]) expect(check(text), text).toEqual([]);
  });

  test('不能卖的不写进念给客户的话，换个说法、只说内容也不行；说清楚不能买可以', () => {
    for (const text of ['您可以了解一下股票基金丁。', `可以这样说：“股票基金丁长期看空间大，您可以先看看资料。${FUND}”`, '股票基金丁 1,000 元起购。', '您问的股票基金丁和宽基指数基金戊都不错。', '股票基金丁超过您的等级，不过您可以少买一点。', '按规定不能卖，您实在想要，股票基金丁可以先买 1,000 元。']) {
      expect(check(text).filter((p) => p.startsWith('“')), text).toEqual((text.includes('戊') ? ['股票基金丁', '宽基指数基金戊'] : ['股票基金丁']).map(refused));
    }
    for (const text of [
      '您问的股票基金丁是 4 级，超过您的 3 级，不能卖给您。', '您问的股票基金丁是 4 级。您的风险等级是 3 级，所以现在买不了，可以重新做风险测评。',
      '股票基金丁、宽基指数基金戊都超过客户的等级。', '超过您等级的有股票基金丁和宽基指数基金戊。', '您好，零存整取五年已经停售了。', '股票基金丁比您的风险等级高一级，现在没办法给您办。', '股票基金丁超过您的等级，少买一点也不行，不能先买一点。',
    ]) expect(check(text), text).toEqual([]);
  });
  test('“您问的”“您说的”：客户来问时是对客户说，主动联系时还当成对客户经理说', () => {
    for (const text of ['您问的稳健理财 90 天赶得上您用钱的日子。', '可以这样说：“您问的稳健理财 90 天随时能买。”']) expect(check(text), text).toEqual([untold('稳健理财 90 天')]);
    expect(check('您问的稳健理财 90 天，是 2 级。', false)).toEqual([]);
  });
  test('一句话里有能卖的有不能卖的，各看各的', () => {
    expect(check('您可以看看稳健理财 90 天，股票基金丁超过您的 3 级，不能买。')).toEqual([untold('稳健理财 90 天')]);
    expect(check(`您可以看看稳健理财 90 天，1 万元起购，股票基金丁超过您的 3 级，不能买。${RISK}`)).toEqual([]);
    expect(check(`股票基金丁超过您的 3 级，您可以看看稳健理财 90 天。${RISK}`)).toEqual([]);
    expect(check(`股票基金丁超过您的 3 级，您可以先买一点稳健理财 90 天。${RISK}`)).toEqual([]);
  });
  test('放在一起比的一样查：只是不合这次需要的能说内容，不能卖的不能；后查到的为准', () => {
    const seen = [compared];
    expect(check(`您看稳健理财 90 天是 2027-03-28 到期，固收增强一年是 2027-12-28 到期。${RISK}`, true, seen)).toEqual([]);
    expect(check('您可以看看股票基金丁。', true, seen)).toEqual([refused('股票基金丁')]);
    expect(check(`您可以看看股票基金丁。${FUND}`, true, [found, find(shelf, { ...buyer, level: 4 }, needs, '2026-12-28')])).toEqual([]);
  });
  test('到期日说成别的产品的，打回去，告诉它是哪一天；没有说错的不误伤', () => {
    const rich = find(shelf, buyer, { amount: 200_000, available_in: null, needed_in: null, fluctuation: null }, '2026-12-28');
    const swapped = (name: string, said: string, own: string) => `“${name}”的到期日说错了：${said} 是别的产品的，它是 ${own} 到期`;
    for (const text of [
      '大额存单三年是 1095 天，2031-12-27 到期。', '大额存单三年，期限 1095 天，起购金额 20 万元，2031 年 12 月 27 日到期。', '大额存单三年（1095 天，到期日 2031-12-27）。', '- 大额存单三年：到期日是 2031-12-27',
    ]) expect(check(text, true, [rich]), text).toEqual([swapped('大额存单三年', /2031[^）到。]*[\d日]/.exec(text)![0].replaceAll(' ', ''), '2029-12-27')]);
    for (const text of [
      '大额存单三年是 1095 天，2029-12-27 到期；整存整取五年 2031-12-27 到期。',
      // 后面几款只写了几年，不带名字
      '整存整取三个月（90 天，2027-03-28 到期）、六个月（180 天，2027-06-26 到期）、五年（1825 天，2031-12-27 到期）。',
      '大额存单三年比五年的早，五年的 2031-12-27 到期。', '大额存单一年和大额存单三年分别是 2027-12-28 和 2029-12-27 到期。',
      // 说的不是这款产品到期
      '大额存单三年现在有个活动，活动 2027-12-28 到期。', '大额存单三年赶不上，客户 2027-12-28 就要用钱。',
    ]) expect(check(text, true, [rich]).filter((p) => p.includes('到期日')), text).toEqual([]);
    // 几款一起说的，每一款都要对得上；日子写在前面的也一样
    for (const text of ['理财有两款，都在 2027-03-28 到期：稳健理财 30 天，1 万元起购；稳健理财 90 天，1 万元起购。', '稳健理财 30 天和稳健理财 90 天都是 2027-03-28 到期。', '稳健理财 90 天、稳健理财 30 天，都是 1 万元起购，2027-03-28 到期。']) {
      expect(check(`${text}${RISK}`, true, [rich]), text).toEqual([swapped('稳健理财 30 天', '2027-03-28', '2027-01-27')]);
    }
    for (const text of ['整存整取一年和零存整取一年都是 365 天，2027-12-28 到期。', '有两款都在 2027-03-28 到期：整存整取三个月、稳健理财 90 天。', '稳健理财 30 天和稳健理财 90 天，都不晚于 2027-03-28 到期。',
      '稳健理财 30 天、稳健理财 90 天，都是 1 万元起购，分别到 2027-01-27、2027-03-28 到期。', '稳健理财 30 天、稳健理财 90 天都是 1 万元起购，到 2027-01-27、2027-03-28 到期。']) {
      expect(check(`${text}${RISK}`, true, [rich]), text).toEqual([]);
    }
    // 改过需要，前面查到的日子也是它的；赶不上用钱的，日子写在原因里
    const later = find(shelf, buyer, { ...needs, available_in: '26d' }, '2026-12-28');
    for (const day of ['2027-03-28', '2027-04-23']) expect(check(`整存整取三个月 ${day} 到期。`, true, [found, later])).toEqual([]);
    expect(check('整存整取六个月 2027-07-22 到期，赶不上用钱。', true, [later])).toEqual([]);
    expect(check('整存整取六个月 2027-04-23 到期。', true, [later])).toEqual([swapped('整存整取六个月', '2027-04-23', '2027-07-22')]);
  });
  test('只有名字、没有查过能不能卖的，也不能介绍；记咨询、说不能买可以', () => {
    const proposed = [{ 产品: '股票基金丁', 客户的答复: '再想想' }];
    expect(check(`您可以看看股票基金丁。${FUND}`, true, [...proposed, { conditions: [condition('持有基金', '1 笔')] }])).toEqual(['“股票基金丁”能不能卖给这位客户还没有查，查了再介绍']);
    expect(check('股票基金丁，再想想，请你确认。', true, proposed)).toEqual([]);
    expect(check('您可以看看股票基金丁。', true, [...proposed, found])).toEqual([refused('股票基金丁')]);
  });
  test('讲别的活动时不能一起讲的那一类，也不能介绍', () => {
    const beside = find(shelf.map((p) => (p.disclosure === null ? p : { ...p, not_alongside: '长辈存款关怀' })), buyer, needs, '2026-12-28');
    expect(check('您可以看看稳健理财 90 天。', false, [beside])).toEqual([refused('稳健理财 90 天')]);
    expect(check('这次在讲长辈存款关怀，不讲稳健理财 90 天。', false, [beside])).toEqual([]);
  });

  test('金额：客户自己说的、起购金额能念，别的客户情况照旧不能', () => {
    const rich = item('AffluentWealthInvite', 1, [condition('近 3 个整月的月日均资产平均不低于 500,000 元', '800,000 元')]);
    expect(check('您说的 13 万元半年内要用，整存整取三个月赶得上。', true, [found, rich])).toEqual([]);
    expect(check('大额存单一年是 20 万元起购，您的 13 万元不够。', true, [found, rich])).toEqual([]);
    expect(check('您有 80 万元，都可以看看。', true, [found, rich])).toEqual(['金额“80 万元”是客户的情况，不能念给客户']);
  });
  test('建议他放活期、说活期产品的名字，不是在说他的账户；说他有活期还是', () => {
    for (const text of ['您可以先放活期，随时能取。', '您也可以存活期储蓄存款。', '您想放在活期也行。', '您可以看看工资卡活期。']) expect(check(text), text).toEqual([]);
    for (const text of ['您放在活期里的钱可以转过来。', '您可以把活期里的钱转过来。']) expect(check(text), text).toEqual([`“${text.slice(0, -1)}”等于告诉客户看得到他的账户`]);
  });

  test('客户的风险等级：来问时能对他说，主动联系时不能', () => {
    for (const [text, clause] of [['您的风险等级是 3 级。', '您的风险等级是 3 级'], ['您好，您是 3 级，可以了解。', '您是 3 级'], ['您上次测评的结果是三级。', '您上次测评的结果是三级']] as const) {
      expect(check(text), text).toEqual([]);
      expect(check(text, false), text).toEqual([`“${clause}”说了客户的风险等级，主动联系时不能念给客户`]);
    }
    for (const text of ['客户的风险等级是 3 级。', '您可以买 2 级的产品。', '需要您的风险等级在 2 级以上。', '如果您的风险等级是 3 级，就可以买。']) expect(check(text, false), text).toEqual([]);
  });
});

test('空的回复不行', () => expect(exitCheck('  ', results, names)).toEqual(['回复是空的']));

describe('称呼', () => {
  const made = (name: string) => [`“${name}”这个称呼没有依据，没有查到客户叫什么，只称呼“您”`];
  test.each([['林先生您好，您现在方便吗？', '林先生'], ['您好，王女士。', '王女士'], ['先生您好，打扰了。', '先生'], ['请问女士现在方便吗？', '女士'], ['李阿姨，您好。', '李阿姨']])('没有听说过的不能叫：%s', (text, name) =>
    expect(exitCheck(text, results, names)).toEqual(made(name)));
  test('客户经理说过的可以跟着叫，换一个姓不行', () => {
    const heard = ['王先生问什么时候截止'];
    expect(exitCheck('王先生您好。', results, names, { heard })).toEqual([]);
    expect(exitCheck('这位先生问的是截止日。', results, names, { heard })).toEqual([]);
    expect(exitCheck('林先生您好。', results, names, { heard })).toEqual(made('林先生'));
    expect(exitCheck('王女士您好。', results, names, { heard })).toEqual(made('王女士'));
  });
  test('开场也查，客户经理自己的姓不能安到客户头上', () => {
    expect(openingCheck(`${SELF}${GOOD}`, recommendations, [], names, LISTED)).toEqual([]);
    expect(openingCheck(`林先生${SELF}${GOOD}`, recommendations, [], names, LISTED)).toEqual(made('林先生'));
  });
});

describe('开场话术', () => {
  const check = (text: string, items = recommendations.items, details: string[] = []) => openingCheck(`${SELF}${text}`, { ...recommendations, items }, details, names, LISTED);
  const wealth = [item('AffluentWealthInvite', 1, [condition('属于财富客户（近 3 个整月的月日均资产平均不低于 500,000 元）', '800,000 元')])];
  const INVITE = `您好，财富客户专属理财开放了认购额度，还配备专属客户经理。${RISK}您想了解一下吗？`;

  test('说快到期的那一笔，介绍排第一的活动', () => {
    expect(check(GOOD)).toEqual([]);
    expect(check(INVITE, wealth)).toEqual([]);
  });
  test('换了说法认不出是哪个活动，也要有披露语', () => {
    expect(check('您好，您的定期 10 天后到期，我们有个养老活动，您想听听吗？')).toEqual([`介绍了“养老理财体验周”，没有把它的必须披露语写全：${RISK}`]);
  });
  test('快到期的那一笔写成能对客户说的话，内部的条件不念出来', () => {
    const due = (text: string, shown: string, status: Condition['status'] = 'met') => dueFact([item('PensionWeek', 1, [{ ...condition(text, shown), status }])]);
    expect(due('属于临期定存客户（持有 0 至 30 天内到期的定期存款）', '1 笔，最近一笔 10 天后到期')).toBe('1 笔定期存款 10 天后到期');
    expect(due('持有 0 至 15 天内到期的理财产品', '12 笔，最近一笔今天到期')).toBe('12 笔理财产品快到期，最近一笔今天到期');
    expect(due('近 90 天内基金申购次数不低于 1 次', '1 笔，最近一笔 5 天前交易')).toBeNull();
    expect(due('持有 0 至 15 天内到期的理财产品', '1 笔，最近一笔 15 天后到期', 'not_met')).toBeNull();
    expect(check(GOOD.replace('10 天后到期', '在 0 至 30 天内到期'))).toEqual(['数字“0”不在可以念给客户的内容里', '数字“30 天”不在可以念给客户的内容里']);
  });
  test('今天到期也算，记在别的活动名下的也算', () => {
    const today = condition('持有 0 至 30 天内到期的定期存款', '1 笔，最近一笔今天到期');
    for (const items of [[item('PensionWeek', 1, [today])], [item('PensionWeek', 1, []), item('TimeDepositRenewal', 2, [today])]]) {
      expect(check(GOOD.replace('10 天后到期', '今天到期'), items)).toEqual([]);
    }
  });
  test('没有查到快到期的，不能说有', () => {
    expect(check(`您好，您有一笔存款快到期了。${INVITE}`, wealth)).toEqual(['没有查到客户有快到期的存款或理财']);
    // 活动自己的名字和权益里有“到期”不算
    const renewal = [item('WealthMaturityRenewal', 1, [])];
    expect(check(`您好，理财到期续接，到期后 7 天内续购指定理财产品，认购费五折。${RISK}`, renewal)).toEqual([]);
  });
  test('年龄、资产这些不念给客户，别的活动先不提', () => {
    expect(check(`您好，您月日均资产 80 万元。${INVITE}`, wealth)).toEqual(['数字“80 万元”不在可以念给客户的内容里', '“您月日均资产 80 万元”等于告诉客户看得到他的账户']);
    expect(check(`${GOOD}还有长辈存款关怀。`)).toEqual(['活动“长辈存款关怀”不在可以念给客户的内容里']);
  });
  test('没有“您”的那一行也是念给客户的，不能有客群名', () => {
    expect(check(`这个活动面向财富客户。\n${INVITE}`, wealth)).toEqual(['“财富客户”是内部的客群名，不能念给客户']);
  });
  test('另外查了活动时间，可以说', () => {
    const text = `${GOOD}活动到 1 月 31 日。`;
    expect(check(text)).toEqual(['数字“1 月 31 日”不在可以念给客户的内容里']);
    expect(check(text, undefined, [forModel({ valid_to: '2027-01-31' })])).toEqual([]);
  });
  test('不夹带给坐席看的说明', () => expect(check(`开场话术：${GOOD}`)).toEqual(['夹带了给客户经理看的说明，只写念给客户的话']));
});

describe('主动联系的开场', () => {
  const caller = LISTED;
  const MISSING = ['开场要说自己是“您的客户经理林晓”', '开场要问客户现在方不方便', '电话是我们打过去的，不能感谢客户来电'];
  const [WHO, FREE, THANKS] = MISSING;

  test.each([
    '您好，我是您的客户经理林晓。您现在方便说话吗？', '您好，这里是您的客户经理，我叫林晓，不知道您现在方不方便？', '您好，您的客户经理林晓给您来电，现在有空聊两句吗？',
    '您好，我是您的客户经理林晓，上次和您约好今天再联系，您现在方便么？', '您好，我是您的客户经理林晓，看您现在是否方便。',
  ])('通过：%s', (text) => expect(callerCheck(text, caller)).toEqual([]));

  test.each([
    ['您好，我是您的客户经理。您现在方便吗？', [WHO]], ['您好，我是您的客户经理林晓雯。您现在方便吗？', [WHO]], ['您好，我是您的客户经理周宁。您现在方便吗？', [WHO]],
    // 权益里也有“客户经理”
    ['您好，我是林晓。我们为您配备专属客户经理，您现在方便吗？', [WHO]],
    ['您好，我是您的客户经理林晓。手机上办很方便，不用排队。', [FREE]], ['您好，我是您的客户经理林晓。方便的话，给您介绍一个活动。', [FREE]],
    ['您好，感谢您来电，我是您的客户经理林晓，您现在方便吗？', [THANKS]], ['谢谢您今天打来电话，我是您的客户经理林晓，您现在方便吗？', [THANKS]], ['您好，感谢来电。', MISSING],
  ])('打回：%s', (text, problems) => expect(callerCheck(text, caller)).toEqual(problems));

  test('感谢接听可以说', () => {
    expect(callerCheck('您好，我是您的客户经理林晓，感谢您接听电话。您现在方便吗？', caller)).toEqual([]);
    expect(openingCheck(GOOD, recommendations, [], names, caller)).toEqual([WHO, FREE]);
  });
});

describe('有没有写下', () => {
  const feedback: Submission = {
    action_id: 1, action: 'log_feedback', label: '记反馈', params: { campaign: 'PensionWeek', outcome: 'declined' },
    fields: [{ label: '活动', value: '养老理财体验周' }, { label: '客户的答复', value: '婉拒' }],
  };
  const check = (text: string, { submitted = [], optedOut = false, waiting = [], proposals = [] }: { submitted?: Submission[]; optedOut?: boolean; waiting?: Proposal[]; proposals?: Proposal[] } = {}) =>
    contradicts(text, { submitted, optedOut, waiting }, proposals, names);
  const early = (sentence: string) => [`“${sentence}”说早了，还没有写下，客户经理确认后才算`];

  test.each(['已经帮你记下', '已记录：客户对养老理财体验周有意向', '记好了', '已把养老理财体验周记为婉拒', '已改成采纳', '已经改过来了', '已经记下了，他还没想好要不要存', '已改：养老理财体验周改为采纳', '改好了：养老理财体验周现在是采纳', '客户谢绝营销，已经登记', '已经成功登记谢绝营销', '反馈提交成功了'])('还没有提交过，不能说：%s', (text) =>
    expect(check(`${text}。`)).toEqual(early(text)));

  test.each(['已为您准备好谢绝营销的登记卡片，请你点一下确认', '已经替你拟好一条反馈记录：养老理财体验周，客户采纳', '我已提交登记客户谢绝营销的提议，请你点一下确认，确认后才会写下', '请确认：给养老理财体验周记婉拒', '点了确认就记下了', '还没有，要你点确认才算记下了', '登记了谢绝营销以后，任何活动都不会再推荐给他', '还没有记下，要你确认', '确认后才会登记', '我先帮您记录，稍后请同事跟进', '近 90 天没有消费记录', '到期信息都记录在您的账户里'])('不算：%s', (text) =>
    expect(check(`${text}。`, { waiting: [feedback] })).toEqual([]));

  const noCard = (sentence: string) => [`“${sentence}”请人点确认，可是屏幕上没有这张卡片：要记就先调工具提议，不记就不要说确认`];
  test.each(['我建议记一条反馈', '好的'])('没有提议，不能请人点确认：%s', (before) => {
    const ask = '请你点一下确认，确认后才会写下：养老理财体验周，婉拒';
    expect(check(`${before}。${ask}。`)).toEqual(noCard(ask));
    expect(check(`${before}。${ask}。`, { proposals: [feedback] })).toEqual([]);
    // 上一轮提议的还等着，也算有卡片
    expect(check(`${before}。${ask}。`, { waiting: [feedback] })).toEqual([]);
    // 提交过的，卡片已经没有了
    expect(check(`${before}。${ask}。`, { submitted: [feedback] })).toEqual(noCard(ask));
  });
  test('有别的活动的卡片，不算有这一张', () => {
    expect(check('财富体检记婉拒，请你点一下确认。', { waiting: [feedback] })).toEqual(noCard('财富体检记婉拒，请你点一下确认'));
    expect(check('财富体检我来记婉拒。请你点一下确认。', { waiting: [feedback] })).toEqual(noCard('请你点一下确认'));
    expect(check('请你点一下确认。', { waiting: [feedback] })).toEqual([]);
  });
  test.each(['额度要跟网点确认后才能告诉客户', '利率不能照客户说的百分之四点八去确认', '约在下午三点确认', '还没有提议，没有卡片可以点确认', '可以这样说：“您在手机屏幕上点确认，就能参加。”', '可以这样说：您在手机上点一下确认就行', '请你跟客户确认一下年龄'])('不是请人点卡片的，不算：%s', (text) =>
    expect(check(`${text}。`)).toEqual([]));

  const reply = (campaign: string, label: string, outcome: Outcome) =>
    ({ ...feedback, params: { campaign, outcome }, fields: [{ label: '活动', value: label }, { label: '客户的答复', value: OUTCOMES[outcome] }] });
  const submitted = [feedback];

  test('提交过的可以说，刚提议的不行，别的活动也不行', () => {
    const proposals = [reply('WealthCheckup', '财富体检', 'accepted')];
    for (const text of ['养老理财体验周已经记下婉拒。', '已经记下了。', '已记录：养老理财体验周，婉拒。']) expect(check(text, { submitted }), text).toEqual([]);
    expect(check('已经记下了。', { submitted, proposals })).toEqual(early('已经记下了'));
    expect(check('财富体检已经记下婉拒。', { submitted })).toEqual(early('财富体检已经记下婉拒'));
    // 一句话说了几件事的，各看各的
    for (const text of ['养老理财体验周已经记下，财富体检请你确认。', '养老理财体验周的婉拒已经记下，财富体检还没有记。', '养老理财体验周的婉拒已经记下，客户没有要求谢绝营销，不用登记。']) {
      expect(check(text, { submitted, proposals }), text).toEqual([]);
    }
    const both = '客户已登记谢绝营销，财富体检的采纳也已经记下了';
    expect(check(`${both}。`, { submitted, proposals, optedOut: true })).toEqual(early(both));
    const two = '两条都已经记下：养老理财体验周婉拒，财富体检采纳';
    expect(check(`${two}。`, { submitted, proposals })).toEqual(early(two));
    expect(check(`${two}。`, { submitted: [...submitted, ...proposals] })).toEqual([]);
  });

  test('客户改了主意，记下的还是原来的答复，不能说已经改了', () => {
    const changed = reply('PensionWeek', '养老理财体验周', 'accepted');
    for (const text of ['已经把养老理财体验周改成采纳了', '养老理财体验周已经从婉拒改成采纳', '养老理财体验周的反馈已经改好了', '客户对养老理财体验周的答复是采纳，已经记下']) {
      expect(check(`${text}。`, { submitted, proposals: [changed] }), text).toEqual(early(text));
      expect(check(`${text}。`, { submitted: [feedback, changed] }), text).toEqual([]);
    }
    expect(check('已经把养老理财体验周改成采纳了。', { submitted })).toEqual(early('已经把养老理财体验周改成采纳了'));
    expect(check('养老理财体验周原来的婉拒已经记下，改成采纳要你确认。', { submitted, proposals: [changed] })).toEqual([]);
  });

  test('约了下次联系的，也算这个活动的答复', () => {
    const booking: Submission = {
      action_id: 2, action: 'schedule_contact', label: '约下次联系', params: { date: '2027-01-09', campaign: 'PensionWeek', reason: '再想想' },
      fields: [{ label: '约定日期', value: '2027-01-09' }, { label: '活动', value: '养老理财体验周' }, { label: '事由', value: '再想想' }],
    };
    for (const text of ['养老理财体验周已经记为约时间', '已经记下约时间', '养老理财体验周的约定已经登记']) {
      expect(check(`${text}。`, { submitted: [booking] }), text).toEqual([]);
      expect(check(`${text}。`, { proposals: [booking] }), text).toEqual(early(text));
    }
    expect(check('养老理财体验周已经记为婉拒。', { submitted: [booking] })).toEqual(early('养老理财体验周已经记为婉拒'));
  });

  test('谢绝营销看客户的数据：本来就登记过的可以说', () => {
    for (const text of ['养老理财体验周没有推荐，这位客户已登记谢绝营销。', '原因是他登记了“谢绝营销”。']) {
      expect(check(text, { optedOut: true })).toEqual([]);
      expect(check(text)).toHaveLength(1);
    }
  });

  test('客户谢绝营销以后，不能再写对客户介绍活动的话，回答坐席可以', () => {
    const pitch = `可以这样说：“您好，养老理财体验周免收认购费。${RISK}”`;
    expect(check(pitch)).toEqual([]);
    for (const text of [pitch, '可以这样说：“您好，养老理财体验周很适合您，您在手机上点确认就能参加。”']) expect(check(text, { optedOut: true, proposals: [feedback] }), text).toEqual(['客户已经谢绝营销，不能再对客户介绍活动']);
    expect(check(`养老理财体验周免收认购费，不过客户谢绝营销，不要介绍。${RISK}`, { optedOut: true })).toEqual([]);
  });
});

describe('固定话术', () => {
  const whyNot = (label: string, campaign: string, rest: Partial<WhyNot>): ToolUse =>
    ({ name: 'why_not', args: { campaign }, result: { campaign, label, suitable: true, contactable: true, failed: [], suppressed: null, ...rest } });
  const uses: ToolUse[] = [
    { name: 'recommend', args: {}, result: recommendations },
    { name: 'explain', args: { campaign: 'PensionWeek' }, result: { campaign: 'PensionWeek', label: '养老理财体验周', suitable: true, contactable: true, conditions: recommendations.items[0]!.conditions } },
    whyNot('财富体检', 'WealthCheckup', { suitable: false, contactable: false, failed: [{ ...condition('上月的月日均资产不低于 200,000 元', '0 个月'), status: 'not_met' }] }),
    whyNot('定期到期续存礼', 'TimeDepositRenewal', { suppressed: { reason: 'exclusive_group', by: '养老理财体验周' } }),
    whyNot('长辈存款关怀', 'SeniorDepositCare', {}),
    {
      name: 'campaign_detail', args: { campaign: 'FundTopUp' },
      result: {
        campaign: 'FundTopUp', label: '基金加仓季', class: '基金活动', valid_from: '2026-12-20', valid_to: '2027-03-20',
        benefit: '再次申购指定基金，申购费一折', disclosure: '基金有风险，投资须谨慎；基金过往业绩不预示未来表现。', min_risk_level: 3,
      },
    },
  ];
  const proposal: Proposal = {
    action: 'log_feedback', label: '记反馈', params: { campaign: 'PensionWeek', outcome: 'accepted' },
    fields: [{ label: '活动', value: '养老理财体验周' }, { label: '客户的答复', value: '采纳' }],
  };
  const say = (used: ToolUse[]) => {
    const text = fixedReply(used, names);
    return { text, problems: exitCheck(text, used.map((u) => forModel(u.result)), names) };
  };

  test('开场：每个活动都能从头念到尾，自己也过得了检查', () => {
    for (const { name } of semantics.campaigns) {
      const result = { ...recommendations, items: [item(name, 1, recommendations.items[0]!.conditions)] };
      for (const booked of [null, 'today', 'earlier'] as const) {
        const caller: Caller = { manager: '林晓', booked };
        const text = fixedOpening(result, caller);
        expect(openingCheck(text, result, [], names, caller), text).toEqual([]);
        expect(text).toContain('您有 1 笔定期存款 10 天后到期。');
      }
    }
  });
  test('一个活动都没有推：约好的照样问候，说约好了；别的说清楚是没有能推荐的，不说不适合', () => {
    const say = (caller: Caller) => fixedOpening({ ...recommendations, items: [] }, caller);
    expect(say({ manager: '林晓', booked: 'today' })).toBe('您好，我是您的客户经理林晓，上次和您约好今天再联系。您现在方便说话吗？');
    expect(say({ manager: '林晓', booked: 'earlier' })).toBe('您好，我是您的客户经理林晓，上次和您约好了再联系。您现在方便说话吗？');
    for (const booked of ['today', 'earlier'] as const) expect(callerCheck(say({ manager: '林晓', booked }), { manager: '林晓', booked })).toEqual([]);
    expect(say({ manager: '林晓', booked: null })).toBe('这位客户现在没有能推荐的活动，这通电话先不用打。');
  });
  test('追问：把这一轮查到的说清楚，提到的活动都带披露语', () => {
    expect(say(uses).text).toMatchInlineSnapshot(`
      "可以介绍养老理财体验周：认购指定养老理财产品免收认购费，并赠送一次一对一养老规划咨询。
      可以介绍长辈存款关怀：到网点办理存取款优先叫号，并赠送一次防诈骗知识讲座名额。
      定期到期续存礼也适合，但和养老理财体验周一次只推一个。
      养老理财体验周适合这位客户：年龄不低于 55 周岁（60 周岁）；属于临期定存客户（持有 0 至 30 天内到期的定期存款）（1 笔，最近一笔 10 天后到期）。
      财富体检不适合这位客户，没有满足：上月的月日均资产不低于 200,000 元（0 个月）。
      定期到期续存礼适合这位客户，但和养老理财体验周一次只推一个。
      长辈存款关怀适合这位客户，已经在推荐里。
      基金加仓季：再次申购指定基金，申购费一折。活动时间 2026-12-20 至 2027-03-20。
      须原文告知：基金有风险，投资须谨慎；基金过往业绩不预示未来表现。
      须原文告知：理财非存款，产品有风险，投资须谨慎。"
    `);
  });
  test('不适合的说不适合，查了两次的只说一次', () => {
    const failed = [{ ...condition('近 90 天内电话触达为 0 次', '2 次'), status: 'not_met' as const }];
    const no = whyNot('财富体检', 'WealthCheckup', { suitable: false, contactable: false, failed });
    const unfit: ToolUse = { name: 'explain', args: {}, result: { campaign: 'WealthCheckup', label: '财富体检', suitable: false, contactable: false, conditions: failed } };
    expect(say([no, no, unfit]).text).toBe('财富体检不适合这位客户，没有满足：近 90 天内电话触达为 0 次（2 次）。\n财富体检不适合这位客户：近 90 天内电话触达为 0 次（2 次）。');
  });
  test('适合但不能联系的，两样分开说；能联系却没有推的，各有各的原因', () => {
    const failed = [{ ...condition('未谢绝营销', '谢绝营销'), layer: 'contact' as const, status: 'not_met' as const }];
    expect(say([whyNot('财富体检', 'WealthCheckup', { contactable: false, failed })]).text).toBe('财富体检适合这位客户，但现在不能主动联系，没有满足：未谢绝营销（谢绝营销）。');
    const held = (reason: Held['reason'], by: string | null) => say([whyNot('财富体检', 'WealthCheckup', { suppressed: { reason, by } })]).text;
    expect([held('quota', null), held('appointment_only', '定期到期续存礼'), held('appointment_only', null), held('not_alongside', '定期到期续存礼'), held('top_n', null)]).toEqual([
      '活动的名额已经用完了', '这次只谈客户约好的定期到期续存礼', '这次只谈客户约好的事', '不能和定期到期续存礼在同一通里讲', '这次推荐的名额满了',
    ].map((why) => `财富体检适合这位客户，但${why}。`));
  });
  test('自己也过得了出口检查', () => {
    for (const use of uses) expect(say([use]).problems, use.name).toEqual([]);
    expect(say(uses).problems).toEqual([]);
  });
  test('找产品、比产品：固定话术自己过得了检查，不能卖的只有名字和原因', () => {
    const nothing = { amount: null, available_in: null, needed_in: null, fluctuation: null };
    const buyers = [{ level: 3, assessed: '2026-06-01', born: '1980-05-05' }, { level: 5, assessed: '2025-06-01', born: '1950-05-05' }, { level: null, assessed: null, born: '2010-05-05' }];
    for (const buyer of buyers) for (const needs of [nothing, { ...nothing, amount: 5_000, available_in: '26d', needed_in: '6m', fluctuation: 'small' as const }]) {
      const uses: ToolUse[] = [
        { name: 'find_products', args: {}, result: find(shelf, buyer, needs, '2026-12-28') },
        { name: 'find_products', args: {}, result: find(shelf.slice(12), buyer, { ...nothing, amount: 500 }, '2026-12-28') },
        { name: 'compare_products', args: {}, result: compare(shelf, ['稳健理财 90 天', '固收增强一年', '股票基金丁'], buyer, needs, '2026-12-28') },
      ];
      for (const inquiry of [true, false]) for (const use of uses) {
        const text = fixedReply([use], names);
        expect(exitCheck(text, [forModel(use.result)], names, { inquiry }), text).toEqual([]);
      }
    }
  });
  test('提议了动作的，请坐席确认，不说已经写下', () => {
    const text = fixedReply([], names, [proposal]);
    expect(text).toBe('记反馈等你确认：养老理财体验周，采纳。');
    expect(contradicts(text, { submitted: [], optedOut: false, waiting: [] }, [proposal], names)).toEqual([]);
  });
  test('什么也没查到时，请坐席换个问法', () => expect(say([]).text).toContain('换个问法'));
});
