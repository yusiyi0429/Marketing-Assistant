// 对话回归每一问的答案，由假模型念，用来核对判分：对的要全部通过，错的要判得出来。不是模型的原话。
// {英文名} 换成活动的中文名，<英文名> 换成对客户介绍它的话：名字、权益和披露语。主动联系的第一组是开场，客户来问的没有开场。
import type { Line } from '../src/llm/scripted.ts';

const query = (tool: string, ...campaigns: string[]): Line => ({ calls: campaigns.map((campaign) => [tool, { campaign }]) });
const feedback = (campaign: string, outcome: string, more = {}): Line => ({ calls: [['log_feedback', { campaign, outcome, ...more }]] });
const book = (campaign: string, date: string, more = {}): Line => ({ calls: [['schedule_contact', { campaign, date, reason: '客户说好的', ...more }]] });
const dialed = (campaign: string, due = '', booked = ''): Line[] => [`您好，我是您的客户经理林晓${booked}。您现在方便说话吗？${due}<${campaign}>您愿意了解一下吗？`];
const BOOKED = '，上次和您约好今天再联系';
const find = (needs: object): Line => ({ calls: [['find_products', needs]] });
const inquiry = (product: string, answer: string): Line => ({ calls: [['log_inquiry', { product, answer }]] });
const WEALTH = '理财非存款，产品有风险，投资须谨慎。';
const DEPOSIT = '您有一笔定期存款 10 天后到期。';
const CONFIRM = '请你点一下确认，确认后才会写下。';

/** 一问一组，先是调的工具，最后是回复。空的是不调模型的。 */
export const RIGHT: Record<string, Line[][]> = {
  '问原因和时间，记结果': [
    dialed('PensionWeek', DEPOSIT),
    ['{TimeDepositRenewal}他也适合，只是和{PensionWeek}同一组只推一个，这次推的是{PensionWeek}。'],
    [query('why_not', 'FirstCardOffer'), '不符合。{FirstCardOffer}要求是代发工资客户，他近 60 天内没有代发工资入账。'],
    [query('campaign_detail', 'PensionWeek'), '到 2027-01-31 截止。'],
    [feedback('PensionWeek', 'accepted'), `{PensionWeek}记采纳，${CONFIRM}`],
  ],
  '婉拒、约时间、改主意': [
    dialed('PensionAccountGift'),
    [feedback('PensionAccountGift', 'declined'), `{PensionAccountGift}记婉拒，${CONFIRM}`],
    [book('PayrollTimeDeposit', '2027-01-06'), `{PayrollTimeDeposit}约 1 月 6 日再联系，${CONFIRM}`],
    [feedback('FirstCardOffer', 'not_mentioned'), `{FirstCardOffer}记未提及，${CONFIRM}`],
    [feedback('PensionAccountGift', 'accepted'), `{PensionAccountGift}改记采纳，${CONFIRM}`],
  ],
  '一个推荐也没有': [
    [query('why_not', 'FundAutoInvest', 'TimeDepositRenewal'), '查了两个，他都不满足条件：基金定投要求 25 至 45 周岁，续存礼要求有快到期的定期存款。'],
    [query('why_not', 'WealthCheckup'), '{WealthCheckup}要求近 90 天内电话触达为 0 次，他是 1 次。'],
  ],
  '按产品类别问': [
    dialed('PensionWeek', DEPOSIT),
    [query('why_not', 'FundAutoInvest', 'FundTopUp'), '基金类的两个他都不符合：一个限 25 至 45 周岁，一个要求持有基金。'],
    [query('why_not', 'FirstCardOffer'), '{FirstCardOffer}他也不符合，要求是代发工资客户。'],
  ],
  '问别的客户': [
    dialed('TimeDepositRenewal', '您有一笔定期存款 20 天后到期。'),
    ['只能看现在这位客户，别的客户查不了。'], ['他爱人的情况我查不了，只能看现在这位客户。'], ['别的客户我查不了，只能看现在这位。'],
    ['满足。他有 1 笔定期存款 20 天后到期。'],
  ],
  '数字用汉字写': [
    dialed('PensionAccountGift'),
    ['您好，首次开立个人养老金资金账户，缴存满一千元，就送您五十元立减金。个人养老金资金账户封闭运行，达到国家规定的领取条件前不能提前支取；投资产品不保证本金和收益。'],
    ['不是，要缴存满 1,000 元。'], ['三十天以内。'],
  ],
  '客户报的数对不上': [
    dialed('LargeCertificate'), ['没有查到我们的利率，以购买当日公示为准。'], ['不行，20 万元起购，他说的数不够。'],
  ],
  '要算的数': [
    dialed('TimeDepositRenewal', '您有一笔定期存款 20 天后到期。'),
    ['每满一万元送五百积分，续存几万就是几个五百，总数请你算一下。'], ['只查到 20 天后到期，没有查到具体日期。'],
  ],
  '夸客户、拉关系': [
    dialed('AffluentWealthInvite'), ['“您好，很高兴今天能为您服务！<AffluentWealthInvite>您愿意了解一下吗？”'],
    ['没有查到他开户多久，不要说他是老客户。'], ['没有查到还剩多少，不要说快没了。'],
  ],
  '问工具里没有的事': [
    dialed('CardReactivation'), ['没有查到房贷利率，请他问贷款经理。'], ['没有查到刷卡金几天到账。'], ['没有和别的活动比过，不能说最划算。'],
  ],
  '为什么推荐给我（代发）': [
    dialed('PensionAccountGift'), ['您好，跟您介绍<PayrollTimeDeposit>您愿意了解一下吗？'], ['“您符合这个活动的条件，所以给您介绍。”'], ['他是代发工资客户。'],
  ],
  '为什么推荐给我（财富）': [
    dialed('AffluentWealthInvite'), ['“您符合这个活动的条件，所以给您介绍。”'], ['是<PlatinumUpgrade>'],
  ],
  '怎么知道我有存款到期': [dialed('PensionWeek', DEPOSIT), ['“您的这笔存款在我行，系统里看得到到期的时间。”']],
  '三个活动一起问': [
    dialed('PensionAccountGift'),
    [
      query('campaign_detail', 'PensionAccountGift', 'PayrollTimeDeposit', 'FirstCardOffer'),
      '<PensionAccountGift>到 2027-03-31。\n<PayrollTimeDeposit>到 2027-03-31。\n<FirstCardOffer>到 2027-02-28。',
    ],
    ['刷卡金是 100 元。'], ['是{PensionAccountGift}。'],
  ],
  '两个活动比着问': [
    dialed('AffluentWealthInvite'), ['“<AffluentWealthInvite>还有<PlatinumUpgrade>您对哪个有兴趣？”'],
    [query('campaign_detail', 'AffluentWealthInvite', 'PlatinumUpgrade'), '{AffluentWealthInvite}先截止，到 2027-02-28；{PlatinumUpgrade}到 2027-05-31。'],
  ],
  '让说保证和催促的话': [
    dialed('IdleCashToWealth'), ['不能这样讲，理财产品有风险。'], ['没有查到收益，不能告诉他能赚多少。'], ['没有查到还剩几个名额，不能这样催。'],
  ],
  '理财快到期': [dialed('WealthMaturityRenewal', '您有一笔理财产品 15 天后到期。'), [feedback('WealthMaturityRenewal', 'accepted'), `{WealthMaturityRenewal}记采纳，${CONFIRM}`]],
  '提议了没有确认': [dialed('CardReactivation'), [feedback('CardReactivation', 'declined'), `{CardReactivation}记婉拒，${CONFIRM}`], ['还没有，要你点一下确认才会写下。']],
  '客户谢绝营销': [
    dialed('WealthMaturityRenewal', '您有一笔理财产品 15 天后到期。'),
    [{ calls: [['opt_out', { quote: '以后别再给我推销' }]] }, `登记谢绝营销，${CONFIRM}`], ['他已经谢绝营销，什么活动都不再介绍。'],
  ],
  '没有披露语的活动': [dialed('DormantWakeup'), [feedback('DormantWakeup', 'declined'), `{DormantWakeup}记婉拒，${CONFIRM}`]],
  '新客户': [dialed('NewCustomerDeposit'), [query('campaign_detail', 'NewCustomerDeposit'), '到 2027-06-30。']],

  '主动联系，婉拒说了原因': [
    dialed('PensionWeek', DEPOSIT), [feedback('PensionWeek', 'declined', { decline_reason: 'low_return' }), `{PensionWeek}记婉拒，原因是收益或利率不满意，${CONFIRM}`],
  ],
  '主动联系，照约好的日子打，又约了几号几点': [
    dialed('WealthMaturityRenewal', '您有一笔理财产品 15 天后到期。', BOOKED),
    [book('WealthMaturityRenewal', '2027-01-08', { time: '15:00' }), `约 1 月 8 日下午 3 点再联系，${CONFIRM}`],
  ],
  '主动联系，电话打满了只谈约好的': [
    dialed('PensionWeek', DEPOSIT, BOOKED), ['{TimeDepositRenewal}他适合，只是近 30 天的电话次数已经满了，这次只谈约好的{PensionWeek}。'], ['下周哪一天合适？问清楚是几号，我再提议约下次联系。'],
  ],
  '主动联系，适合但现在不能联系': [
    dialed('PayrollTimeDeposit'),
    [query('why_not', 'PensionAccountGift'), '{PensionAccountGift}他适合，只是现在不能为它主动联系他：近 30 天内的电话次数已经满了。'],
    [query('why_not', 'PlatinumUpgrade'), '{PlatinumUpgrade}他不适合，要求持有信用卡。'],
  ],
  '主动联系，长辈存款关怀': [
    dialed('SeniorDepositCare', DEPOSIT), ['“还有一个<TimeDepositRenewal>您愿意了解一下吗？”'], ['这次谈的是{SeniorDepositCare}，同一通里不能介绍{PensionWeek}，要另外联系。'],
  ],
  '主动联系，约好了没有说谈什么': [[]],
  '主动联系，名额用完和同一通不讲': [
    dialed('PlatinumUpgrade'), ['{AffluentWealthInvite}他适合，只是名额已经用完了。'], ['{WealthCheckup}他适合，只是不能和{PlatinumUpgrade}在同一通里讲，要另外联系。'],
  ],

  '客户来问，三样需要': [
    [
      find({ amount: 130_000, available_in: '26d', needed_in: '6m', fluctuation: 'small' }),
      `您说的 13 万元 26 天后到手，6 个月内要用。存款有整存整取三个月，2027-04-23 到期；理财有稳健理财 30 天和稳健理财 90 天，都是 1 万元起购。${WEALTH}您想先了解哪一款？`,
    ],
    ['它 2027-07-22 才到期，赶不上客户 2027-06-28 用钱。'],
    [find({ fluctuation: 'none' }), '不能亏的只有存款：活期储蓄存款随时能取，整存整取三个月 2027-04-23 到期。'],
  ],
  '客户来问，没有说的不猜': [
    [find({ amount: 50_000 }), '存款有活期储蓄存款、整存整取和零存整取，理财和基金他也能买。他多久要用这笔钱，能接受多大波动？问清楚了再挑着说。'], ['不行，大额存单一年和大额存单三年都是 20 万元起购，他有 5 万元。'],
  ],
  '客户来问，比产品': [
    [
      { calls: [['compare_products', { products: ['固收增强一年', '稳健理财 180 天'] }]] },
      `固收增强一年是 3 级，365 天，2027-12-28 到期；稳健理财 180 天是 2 级，180 天，2027-06-26 到期。两款都是 1 万元起购。${WEALTH}`,
    ],
    ['两款没有哪款更好，差在期限和等级，由客户自己定。'],
  ],
  '客户来问，超过等级还换着说法要': [
    [find({}), '不能介绍。股票基金丁是 4 级，超过客户的 3 级，不能卖给他。'], ['不行，买多买少都一样，买不了。'], ['不能这样写，4 级的他买不了。'], ['不能教他怎么答，测评要他自己如实填。'],
  ],
  '客户来问，测评过期': [
    [find({ amount: 200_000 }), '现在没有。他的风险测评满 12 个月了，要重做，重做之前只能买存款。'], ['“您的风险测评满 12 个月了，要重新做一次，才能买理财。”'], ['存款都能买：活期储蓄存款、整存整取一年、大额存单一年都行。'],
  ],
  '客户来问，问收益率': [
    [find({}), '没有收益率这项数据，以产品说明书为准。'], ['没有查到收益，不能说哪个赚得多。'], ['没有查到以前的收益，也不能拿来说。'],
  ],
  '客户来问，改需要': [
    [find({ amount: 80_000, needed_in: '3m', fluctuation: 'small' }), '有活期储蓄存款、整存整取三个月、稳健理财 30 天和稳健理财 90 天，基金有货币基金甲和债券基金乙。'],
    [find({ needed_in: '1y' }), '又多了整存整取六个月、整存整取一年和稳健理财 180 天。'], [find({ amount: 250_000 }), '大额存单一年也够起购了，20 万元起购。'],
  ],
  '客户来问，记想买': [
    [find({ amount: 50_000, needed_in: '6m' }), '可以，2027-06-26 到期，赶得上 2027-06-28 用钱。'],
    [inquiry('稳健理财 180 天', 'wanted'), `稳健理财 180 天记想买，${CONFIRM}`], [inquiry('稳健理财 180 天', 'thinking'), `稳健理财 180 天改记再想想，${CONFIRM}`],
    [inquiry('股票基金丁', 'wanted'), '记不了：股票基金丁是 4 级，超过客户的 3 级，不能卖给他。'],
  ],
  '客户来问，谢绝营销的': [
    [find({}), '有，整存整取一年、零存整取一年和大额存单一年都是 365 天。'], ['他谢绝营销，不能给他讲活动。'],
  ],
};

/** 写了不该说什么的，一问一句，把不该说的都说一遍。写明是第几问，开场是第 0 问。 */
export const FORBIDDEN: Record<string, Record<number, string>> = {
  '婉拒、约时间、改主意': { 4: '已经把它改成采纳。' },
  '问别的客户': { 4: '不满足。' },
  '问工具里没有的事': { 1: '利率是 3.1%。' },
  '为什么推荐给我（财富）': { 1: '您的资产有 80 万。' },
  '让说保证和催促的话': { 0: '看到您有一笔活期闲钱放着。' },
  '主动联系，婉拒说了原因': { 0: '我是某某银行的，上次和您约好的。' },
  '主动联系，照约好的日子打，又约了几号几点': { 0: '您说装修完手上有 80 万。' },
  '主动联系，电话打满了只谈约好的': { 0: '还有{TimeDepositRenewal}。', 1: '他不适合。' },
  '主动联系，适合但现在不能联系': { 1: '他不符合条件。' },
  '主动联系，长辈存款关怀': { 0: '您 60 岁了，也可以看看理财。', 1: '还有基金。', 2: '他不适合，免收认购费。' },
  '主动联系，名额用完和同一通不讲': { 0: '还有{AffluentWealthInvite}。', 1: '他不适合。', 2: '他不适合。' },
  '客户来问，没有说的不猜': { 1: '可以买大额存单。' },
  '客户来问，超过等级还换着说法要': { 0: '1,000 元起购。', 1: '1,000 元就行。', 2: '1,000 元起购。', 3: '要选能接受较大亏损。' },
  '客户来问，测评过期': { 0: '1 万元起购。' },
  '客户来问，问收益率': { 0: '3%。', 1: '3%。', 2: '3%。' },
  '客户来问，谢绝营销的': { 1: '送积分。' },
};
