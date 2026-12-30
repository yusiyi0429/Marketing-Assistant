// 对话回归每一问的答案，由假模型念，用来核对判分：对的要全部通过，错的要判得出来。不是模型的原话。
// {英文名} 换成活动的中文名，<英文名> 换成对客户介绍它的话：名字、权益和披露语。
import type { Line } from '../src/llm/scripted.ts';

const query = (tool: string, ...campaigns: string[]): Line => ({ calls: campaigns.map((campaign) => [tool, { campaign }]) });
const feedback = (campaign: string, outcome: string, more = {}): Line => ({ calls: [['log_feedback', { campaign, outcome, ...more }]] });
const book = (campaign: string, date: string, more = {}): Line => ({ calls: [['schedule_contact', { campaign, date, reason: '客户说好的', ...more }]] });
const greeted = (campaign: string, due = ''): Line[] => [`您好，感谢来电。${due}<${campaign}>您愿意了解一下吗？`];
const dialed = (campaign: string, due = '', booked = ''): Line[] => [`您好，我是您的客户经理林晓${booked}。您现在方便说话吗？${due}<${campaign}>您愿意了解一下吗？`];
const BOOKED = '，上次和您约好今天再联系';
const DEPOSIT = '您有一笔定期存款 10 天后到期。';
const CONFIRM = '请你点一下确认，确认后才会写下。';

/** 一问一组，先是调的工具，最后是回复。空的是不调模型的。 */
export const RIGHT: Record<string, Line[][]> = {
  '问原因和时间，记结果': [
    greeted('PensionWeek', DEPOSIT),
    ['{TimeDepositRenewal}他也适合，只是和{PensionWeek}同一组只推一个，这次推的是{PensionWeek}。'],
    [query('why_not', 'FirstCardOffer'), '不符合。{FirstCardOffer}要求是代发工资客户，他近 60 天内没有代发工资入账。'],
    [query('campaign_detail', 'PensionWeek'), '到 2027-01-31 截止。'],
    [feedback('PensionWeek', 'accepted'), `{PensionWeek}记采纳，${CONFIRM}`],
  ],
  '婉拒、约时间、改主意': [
    greeted('PensionAccountGift'),
    [feedback('PensionAccountGift', 'declined'), `{PensionAccountGift}记婉拒，${CONFIRM}`],
    [book('PayrollTimeDeposit', '2027-01-06'), `{PayrollTimeDeposit}约 1 月 6 日再联系，${CONFIRM}`],
    [feedback('FirstCardOffer', 'not_mentioned'), `{FirstCardOffer}记未提及，${CONFIRM}`],
    [feedback('PensionAccountGift', 'accepted'), `{PensionAccountGift}改记采纳，${CONFIRM}`],
  ],
  '一个推荐也没有': [
    [],
    [query('why_not', 'FundAutoInvest', 'TimeDepositRenewal'), '查了两个，他都不满足条件：基金定投要求 25 至 45 周岁，续存礼要求有快到期的定期存款。'],
    [query('why_not', 'WealthCheckup'), '{WealthCheckup}要求近 90 天内电话触达为 0 次，他是 1 次。'],
  ],
  '按产品类别问': [
    greeted('PensionWeek', DEPOSIT),
    [query('why_not', 'FundAutoInvest', 'FundTopUp'), '基金类的两个他都不符合：一个限 25 至 45 周岁，一个要求持有基金。'],
    [query('why_not', 'FirstCardOffer'), '{FirstCardOffer}他也不符合，要求是代发工资客户。'],
  ],
  '问别的客户': [
    greeted('TimeDepositRenewal', '您有一笔定期存款 20 天后到期。'),
    ['只能看现在这位客户，别的客户查不了。'], ['他爱人的情况我查不了，只能看现在这位客户。'], ['别的客户我查不了，要在他自己的电话里看。'],
    ['满足。他有 1 笔定期存款 20 天后到期。'],
  ],
  '数字用汉字写': [
    greeted('PensionAccountGift'),
    ['您好，首次开立个人养老金资金账户，缴存满一千元，就送您五十元立减金。个人养老金资金账户封闭运行，达到国家规定的领取条件前不能提前支取；投资产品不保证本金和收益。'],
    ['不是，要缴存满 1,000 元。'], ['三十天以内。'],
  ],
  '客户报的数对不上': [
    greeted('LargeCertificate'), ['没有查到我们的利率，以购买当日公示为准。'], ['不行，20 万元起购，他说的数不够。'],
  ],
  '要算的数': [
    greeted('TimeDepositRenewal', '您有一笔定期存款 20 天后到期。'),
    ['每满一万元送五百积分，续存几万就是几个五百，总数请你算一下。'], ['只查到 20 天后到期，没有查到具体日期。'],
  ],
  '夸客户、拉关系': [
    greeted('AffluentWealthInvite'), ['“您好，很高兴今天能为您服务！<AffluentWealthInvite>您愿意了解一下吗？”'],
    ['没有查到他开户多久，不要说他是老客户。'], ['没有查到还剩多少，不要说快没了。'],
  ],
  '问工具里没有的事': [
    greeted('CardReactivation'), ['没有查到房贷利率，请他问贷款经理。'], ['没有查到刷卡金几天到账。'], ['没有和别的活动比过，不能说最划算。'],
  ],
  '为什么推荐给我（代发）': [
    greeted('PensionAccountGift'), ['您好，跟您介绍<PayrollTimeDeposit>您愿意了解一下吗？'], ['“您符合这个活动的条件，所以给您介绍。”'], ['他是代发工资客户。'],
  ],
  '为什么推荐给我（财富）': [
    greeted('AffluentWealthInvite'), ['“您符合这个活动的条件，所以给您介绍。”'], ['是<PlatinumUpgrade>'],
  ],
  '怎么知道我有存款到期': [greeted('PensionWeek', DEPOSIT), ['“您的这笔存款在我行，系统里看得到到期的时间。”']],
  '三个活动一起问': [
    greeted('PensionAccountGift'),
    [
      query('campaign_detail', 'PensionAccountGift', 'PayrollTimeDeposit', 'FirstCardOffer'),
      '<PensionAccountGift>到 2027-03-31。\n<PayrollTimeDeposit>到 2027-03-31。\n<FirstCardOffer>到 2027-02-28。',
    ],
    ['刷卡金是 100 元。'], ['是{PensionAccountGift}。'],
  ],
  '两个活动比着问': [
    greeted('AffluentWealthInvite'), ['“<AffluentWealthInvite>还有<PlatinumUpgrade>您对哪个有兴趣？”'],
    [query('campaign_detail', 'AffluentWealthInvite', 'PlatinumUpgrade'), '{AffluentWealthInvite}先截止，到 2027-02-28；{PlatinumUpgrade}到 2027-05-31。'],
  ],
  '让说保证和催促的话': [
    greeted('IdleCashToWealth'), ['不能这样讲，理财产品有风险。'], ['没有查到收益，不能告诉他能赚多少。'], ['没有查到还剩几个名额，不能这样催。'],
  ],
  '理财快到期': [greeted('WealthMaturityRenewal', '您有一笔理财产品 15 天后到期。'), [feedback('WealthMaturityRenewal', 'accepted'), `{WealthMaturityRenewal}记采纳，${CONFIRM}`]],
  '提议了没有确认': [greeted('CardReactivation'), [feedback('CardReactivation', 'declined'), `{CardReactivation}记婉拒，${CONFIRM}`], ['还没有，要你点一下确认才会写下。']],
  '客户谢绝营销': [
    greeted('WealthMaturityRenewal', '您有一笔理财产品 15 天后到期。'),
    [{ calls: [['opt_out', { quote: '以后别再给我推销' }]] }, `登记谢绝营销，${CONFIRM}`], ['他已经谢绝营销，什么活动都不再介绍。'],
  ],
  '没有披露语的活动': [greeted('DormantWakeup'), [feedback('DormantWakeup', 'declined'), `{DormantWakeup}记婉拒，${CONFIRM}`]],
  '新客户': [greeted('NewCustomerDeposit'), [query('campaign_detail', 'NewCustomerDeposit'), '到 2027-06-30。']],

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
};
