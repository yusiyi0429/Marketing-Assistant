// 黄金客户和边界客户：手工构造，客户号从 900000001 起，和随机生成的客户不重号。
// 日期都相对基准日写，换一个基准日，下面的预期仍然成立。
import type { Client } from 'pg';
import type { Outcome } from '../api.ts';
import { addDays, addYears, firstOfMonth } from '../dates.ts';
import { FIRST_MANAGER } from './managers.ts';
import { productIds, type ProductClass } from './products.ts';

type Holding = { productClass: ProductClass; amount: number; maturityDate?: string };
type Contact = { channel: 'phone' | 'sms' | 'app'; date: string; /** 不写就是接通。 */ connected?: boolean };
type Txn = { kind: 'payroll' | 'card_spend' | 'fund_purchase' | 'transfer'; date: string; amount: number };
type MonthlyAsset = { month: string; avgAum: number };
/** 以前对某个活动的答复，先答的在前。date 是空的，说明那时候还没有记基准日。 */
type Answer = { campaign: string; outcome: Outcome; date: string | null };

export type GoldenCustomer = {
  id: number;
  note: string;
  birthDate: string;
  openDate: string;
  riskLevel: number | null;
  /** 哪天做的风险测评。 */
  assessedOn: string | null;
  marketingOptOut: boolean;
  holdings: Holding[];
  contacts: Contact[];
  txns: Txn[];
  assets: MonthlyAsset[];
  answers: Answer[];
  /** 这位客户能联系的全部活动，也就是适合和能联系两层都过的，一个不多一个不少。 */
  suitable: string[];
  /** 为哪个活动构造的，预期停在哪一层：适合；资格不满足；资格满足但被策略挡掉。 */
  focus?: { campaign: string; outcome: 'suitable' | 'ineligible' | 'blocked' };
};

type Profile = Omit<GoldenCustomer, 'id' | 'note' | 'suitable' | 'focus'>;

export function goldenCustomers(asOf: string): GoldenCustomer[] {
  const ago = (days: number) => addDays(asOf, -days);
  const ahead = (days: number) => addDays(asOf, days);
  /** 满 n 周岁又过了 100 天，离生日远，不碰年龄边界。 */
  const aged = (years: number) => addDays(addYears(asOf, -years), -100);

  // 什么活动都不适合的底子：50 周岁、开户 200 天、风险等级 3、10 天前测评的、20 天前有一笔转账
  const plain: Profile = {
    birthDate: aged(50), openDate: ago(200), riskLevel: 3, assessedOn: ago(10), marketingOptOut: false,
    holdings: [], contacts: [], txns: [{ kind: 'transfer', date: ago(20), amount: 500 }], assets: [], answers: [],
  };

  const unassessed = { riskLevel: null, assessedOn: null };

  const holding = (productClass: ProductClass, amount: number, maturityDate?: string): Holding => ({ productClass, amount, maturityDate });
  const lumpSum = (days: number) => holding('LumpSumDeposit', 50_000, ahead(days));
  const longDeposit = holding('TimeDeposit', 200_000, ahead(300));
  const longWealth = holding('WealthProduct', 50_000, ahead(300));
  const card = holding('CreditCard', 30_000);
  const fund = holding('Fund', 20_000);
  const phone = (...days: number[]): Contact[] => days.map((d) => ({ channel: 'phone', date: ago(d) }));
  const spend = (days: number, amount: number): Txn => ({ kind: 'card_spend', date: ago(days), amount });
  const payroll = (days: number): Txn => ({ kind: 'payroll', date: ago(days), amount: 12_000 });
  const fundPurchase = (days: number): Txn => ({ kind: 'fund_purchase', date: ago(days), amount: 1_000 });
  /** 从上个月往前数，每个月的月日均资产。 */
  const assets = (...amounts: number[]): MonthlyAsset[] => amounts.map((avgAum, i) => ({ month: firstOfMonth(asOf, -(i + 1)), avgAum }));

  const boundary = (n: number, note: string, profile: Partial<Profile>, suitable: string[]): GoldenCustomer =>
    ({ id: 900_000_000 + n, note, ...plain, ...profile, suitable });

  /** 第 k 个活动（编号同实施计划第 6.5 节）的三位客户：适合、资格不满足、被策略挡掉。 */
  const trio = (
    k: number,
    campaign: string,
    ...cases: [note: string, profile: Partial<Profile>, suitable: string[]][]
  ): GoldenCustomer[] =>
    (['suitable', 'ineligible', 'blocked'] as const).map((outcome, i) => {
      const [note, profile, suitable] = cases[i]!;
      return { id: 900_000_100 + k * 10 + i + 1, note, ...plain, ...profile, suitable, focus: { campaign, outcome } };
    });

  // 边界客户大多围绕养老理财体验周构造：57 周岁、10 天后有定期到期，默认同时适合定期到期续存礼
  const pension: Partial<Profile> = { birthDate: aged(57), holdings: [lumpSum(10)] };
  const both = ['PensionWeek', 'TimeDepositRenewal'];
  const answered = (outcome: Outcome, days: number | null): Answer => ({ campaign: 'PensionWeek', outcome, date: days === null ? null : ago(days) });
  const young: Partial<Profile> = { holdings: [lumpSum(10), holding('DemandDeposit', 150_000)] };

  return [
    boundary(1, '风险等级为空：理财类推不了，存款类不受影响', { ...pension, ...unassessed }, ['TimeDepositRenewal']),
    boundary(2, '谢绝营销：什么都不推', { ...pension, marketingOptOut: true }, []),
    boundary(3, '近 30 天电话触达刚好 1 次', { ...pension, contacts: phone(5) }, both),
    boundary(4, '近 30 天电话触达刚好 2 次：理财类挡掉，存款类的上限是 3 次', { ...pension, contacts: phone(5, 29) }, ['TimeDepositRenewal']),
    boundary(5, '两次电话里有一次在 30 天前当天，不算在近 30 天内', { ...pension, contacts: phone(5, 30) }, both),
    boundary(6, '短信再多也不算电话触达', { ...pension, contacts: [1, 2, 3].map((d) => ({ channel: 'sms', date: ago(d) })) }, both),
    boundary(7, '今天刚满 55 周岁', { ...pension, birthDate: addYears(asOf, -55) }, both),
    boundary(8, '明天才满 55 周岁', { ...pension, birthDate: addDays(addYears(asOf, -55), 1) }, ['TimeDepositRenewal']),
    boundary(9, '2 月 29 日出生，55 周岁以上', { ...pension, birthDate: lastLeapDay(addYears(asOf, -55)) }, both),
    boundary(10, '定期存款今天到期', { ...pension, holdings: [lumpSum(0)] }, both),
    boundary(11, '定期存款刚好 30 天后到期', { ...pension, holdings: [lumpSum(30)] }, both),
    boundary(12, '定期存款 31 天后到期', { ...pension, holdings: [lumpSum(31)] }, []),
    boundary(13, '定期存款昨天已到期', { ...pension, holdings: [lumpSum(-1)] }, []),
    boundary(14, '风险测评明天才满 12 个月', { ...pension, assessedOn: addDays(addYears(asOf, -1), 1) }, both),
    boundary(15, '风险测评今天刚满 12 个月：理财类推不了，存款类不受影响', { ...pension, assessedOn: addYears(asOf, -1) }, ['TimeDepositRenewal']),
    boundary(16, '89 天前婉拒过养老理财体验周：只停这一个活动', { ...pension, answers: [answered('declined', 89)] }, ['TimeDepositRenewal']),
    boundary(17, '90 天前婉拒过养老理财体验周，可以再联系了', { ...pension, answers: [answered('declined', 90)] }, both),
    boundary(18, '89 天前采纳过养老理财体验周，也停', { ...pension, answers: [answered('accepted', 89)] }, ['TimeDepositRenewal']),
    boundary(19, '先婉拒，后来改成约时间：不停', { ...pension, answers: [answered('declined', 20), answered('callback', 10)] }, both),
    boundary(20, '先婉拒，后来那次未提及：不改变前一条，照停', { ...pension, answers: [answered('declined', 20), answered('not_mentioned', 10)] }, ['TimeDepositRenewal']),
    boundary(21, '以前的答复没有记日期：不停', { ...pension, answers: [answered('declined', null)] }, both),
    boundary(22, '近 30 天打过 2 次电话，有一次没接通：只算 1 次', { ...pension, contacts: [...phone(5), { channel: 'phone', date: ago(12), connected: false }] }, both),
    boundary(23, '明天才满 18 周岁：存款类适合但不能联系，理财类不适合', { ...young, birthDate: addDays(addYears(asOf, -18), 1) }, []),
    boundary(24, '今天刚满 18 周岁', { ...young, birthDate: addYears(asOf, -18) }, ['IdleCashToWealth', 'TimeDepositRenewal']),

    ...trio(1, 'PensionWeek',
      ['60 周岁，10 天后有定期到期', { birthDate: aged(60), holdings: [lumpSum(10)] }, ['PensionWeek', 'TimeDepositRenewal', 'SeniorDepositCare']],
      ['只有 50 周岁', { holdings: [lumpSum(10)] }, ['TimeDepositRenewal']],
      ['风险等级 1，低于活动要求的 2', { ...pension, riskLevel: 1 }, ['TimeDepositRenewal', 'SeniorDepositCare']]),

    ...trio(2, 'PensionAccountGift',
      ['50 周岁，10 天前有代发工资', { txns: [payroll(10)] }, ['PensionAccountGift', 'PayrollTimeDeposit', 'FirstCardOffer']],
      ['代发工资停在 60 天前，不算近 60 天', { txns: [payroll(60)] }, []],
      ['近 30 天 2 次电话触达', { txns: [payroll(10)], contacts: phone(3, 12) }, ['PayrollTimeDeposit']]),

    ...trio(3, 'IdleCashToWealth',
      ['两个活期账户合计 11 万，单个都不到 10 万', { holdings: [holding('DemandDeposit', 60_000), holding('DemandDeposit', 50_000)] }, ['IdleCashToWealth']],
      ['活期合计差 1 分钱到 10 万', { holdings: [holding('DemandDeposit', 99_999.99)] }, []],
      ['谢绝营销', { holdings: [holding('DemandDeposit', 150_000)], marketingOptOut: true }, []]),

    ...trio(4, 'WealthMaturityRenewal',
      ['理财刚好 15 天后到期', { holdings: [holding('WealthProduct', 80_000, ahead(15))] }, ['WealthMaturityRenewal']],
      ['理财 16 天后到期', { holdings: [holding('WealthProduct', 80_000, ahead(16))] }, []],
      ['风险测评今天刚满 12 个月', { holdings: [holding('WealthProduct', 80_000, ahead(5))], assessedOn: addYears(asOf, -1) }, []]),

    ...trio(5, 'AffluentWealthInvite',
      ['近 3 个整月平均刚好 50 万', { assets: assets(600_000, 500_000, 400_000) }, ['AffluentWealthInvite', 'WealthCheckup']],
      ['近 3 个整月平均 49 万；第 4 个月很高，但不在窗口内', { assets: assets(490_000, 490_000, 490_000, 2_000_000) }, ['WealthCheckup']],
      ['风险等级 2，低于活动要求的 3', { assets: assets(600_000, 500_000, 400_000), riskLevel: 2 }, ['WealthCheckup']]),

    ...trio(6, 'FundAutoInvest',
      ['30 周岁，没有基金', { birthDate: aged(30) }, ['FundAutoInvest']],
      ['30 周岁，已持有基金，10 天前刚申购过', { birthDate: aged(30), holdings: [fund], txns: [fundPurchase(10)] }, []],
      ['风险等级 2，低于活动要求的 3', { birthDate: aged(30), riskLevel: 2 }, []]),

    ...trio(7, 'FundTopUp',
      ['持有基金，上次申购在 90 天前当天，不算近 90 天', { holdings: [fund], txns: [fundPurchase(90)] }, ['FundTopUp']],
      ['持有基金，89 天前申购过', { holdings: [fund], txns: [fundPurchase(89)] }, []],
      ['近 30 天 2 次电话触达', { holdings: [fund], txns: [fundPurchase(120)], contacts: phone(3, 12) }, []]),

    ...trio(8, 'LargeCertificate',
      ['活期刚好 20 万，已有理财', { holdings: [holding('DemandDeposit', 200_000), longWealth] }, ['LargeCertificate']],
      ['活期差 1 分钱到 20 万，已有理财', { holdings: [holding('DemandDeposit', 199_999.99), longWealth] }, []],
      ['近 30 天 3 次电话触达', { holdings: [holding('DemandDeposit', 250_000), longWealth], contacts: phone(3, 12, 20) }, []]),

    ...trio(9, 'TimeDepositRenewal',
      ['零存整取 20 天后到期', { holdings: [holding('InstallmentDeposit', 30_000, ahead(20))] }, ['TimeDepositRenewal']],
      ['整存整取 45 天后到期', { holdings: [lumpSum(45)] }, []],
      ['谢绝营销', { holdings: [lumpSum(20)], marketingOptOut: true }, []]),

    ...trio(10, 'PayrollTimeDeposit',
      ['代发客户，没有定期；已有信用卡', { txns: [payroll(10), spend(10, 200)], holdings: [card] }, ['PayrollTimeDeposit', 'PensionAccountGift']],
      ['代发客户，持有大额存单，也算定期存款', { txns: [payroll(10)], holdings: [longDeposit] }, ['PensionAccountGift', 'FirstCardOffer']],
      ['近 30 天 3 次电话触达', { txns: [payroll(10)], contacts: phone(3, 12, 20) }, []]),

    ...trio(11, 'NewCustomerDeposit',
      ['开户 89 天', { openDate: ago(89) }, ['NewCustomerDeposit']],
      ['开户刚好 90 天', { openDate: ago(90) }, []],
      ['谢绝营销', { openDate: ago(30), marketingOptOut: true }, []]),

    ...trio(12, 'SeniorDepositCare',
      ['65 周岁，风险等级为空：两个条件满足一个即可', { birthDate: aged(65), ...unassessed }, ['SeniorDepositCare']],
      ['50 周岁，风险等级 2', { riskLevel: 2 }, []],
      ['风险等级 1，但近 30 天 3 次电话触达', { riskLevel: 1, contacts: phone(3, 12, 20) }, []]),

    ...trio(13, 'FirstCardOffer',
      ['代发客户，没有信用卡；已有定期', { txns: [payroll(10)], holdings: [longDeposit] }, ['FirstCardOffer', 'PensionAccountGift']],
      ['代发客户，已有信用卡和定期', { txns: [payroll(10), spend(10, 200)], holdings: [card, longDeposit] }, ['PensionAccountGift']],
      ['61 周岁，超过 60 周岁', { birthDate: aged(61), txns: [payroll(10)], holdings: [longDeposit] }, ['SeniorDepositCare']]),

    ...trio(14, 'CardInstallment',
      ['近 30 天消费合计刚好 5,000 元', { holdings: [card], txns: [spend(5, 3_000), spend(25, 2_000)] }, ['CardInstallment']],
      ['合计 5,500 元，但有一笔在 30 天之外', { holdings: [card], txns: [spend(5, 3_000), spend(35, 2_500)] }, []],
      ['谢绝营销', { holdings: [card], txns: [spend(5, 6_000)], marketingOptOut: true }, []]),

    ...trio(15, 'CardReactivation',
      ['持有信用卡，上次消费在 90 天前当天，不算近 90 天', { holdings: [card], txns: [spend(90, 100)] }, ['CardReactivation']],
      ['89 天前消费过', { holdings: [card], txns: [spend(89, 100)] }, []],
      ['近 30 天 2 次电话触达', { holdings: [card], txns: [], contacts: phone(3, 12) }, []]),

    ...trio(16, 'PlatinumUpgrade',
      ['持有信用卡，月日均资产 80 万', { holdings: [card], txns: [spend(10, 200)], assets: assets(800_000, 800_000, 800_000) }, ['PlatinumUpgrade', 'AffluentWealthInvite', 'WealthCheckup']],
      ['持有信用卡，月日均资产 10 万', { holdings: [card], txns: [spend(10, 200)], assets: assets(100_000, 100_000, 100_000) }, []],
      ['61 周岁，超过 60 周岁', { birthDate: aged(61), holdings: [card], txns: [spend(10, 200)], assets: assets(800_000, 800_000, 800_000) }, ['AffluentWealthInvite', 'WealthCheckup', 'SeniorDepositCare']]),

    ...trio(17, 'FrequentSpenderCashback',
      ['近 30 天刚好 5 笔', { holdings: [card], txns: [1, 5, 10, 20, 29].map((d) => spend(d, 100)) }, ['FrequentSpenderCashback']],
      ['5 笔里有一笔在 30 天前当天，只算 4 笔', { holdings: [card], txns: [1, 5, 10, 20, 30].map((d) => spend(d, 100)) }, []],
      ['谢绝营销', { holdings: [card], txns: [1, 5, 10, 20, 29].map((d) => spend(d, 100)), marketingOptOut: true }, []]),

    ...trio(18, 'PayrollBenefits',
      ['代发客户，开户刚好 365 天；已有信用卡和定期', { openDate: ago(365), txns: [payroll(10), spend(10, 200)], holdings: [card, longDeposit] }, ['PayrollBenefits', 'PensionAccountGift']],
      ['开户 364 天', { openDate: ago(364), txns: [payroll(10), spend(10, 200)], holdings: [card, longDeposit] }, ['PensionAccountGift']],
      ['谢绝营销', { openDate: ago(1000), txns: [payroll(10)], marketingOptOut: true }, []]),

    ...trio(19, 'WealthCheckup',
      ['上月月日均资产刚好 20 万，上次电话在 90 天前当天', { assets: assets(200_000), contacts: phone(90) }, ['WealthCheckup']],
      ['60 天前有过电话触达', { assets: assets(300_000), contacts: phone(60) }, []],
      ['谢绝营销', { assets: assets(300_000), marketingOptOut: true }, []]),

    ...trio(20, 'DormantWakeup',
      ['开户 400 天，上次交易在 180 天前当天，不算近 180 天', { openDate: ago(400), txns: [{ kind: 'transfer', date: ago(180), amount: 500 }] }, ['DormantWakeup']],
      ['开户 400 天，179 天前有交易', { openDate: ago(400), txns: [{ kind: 'transfer', date: ago(179), amount: 500 }] }, []],
      ['谢绝营销', { openDate: ago(400), txns: [], marketingOptOut: true }, []]),
  ];
}

/** 不晚于某天的最近一个 2 月 29 日。 */
function lastLeapDay(date: string): string {
  const year = Number(date.slice(0, 4));
  for (let y = year; ; y--) {
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    if (leap && `${y}-02-29` <= date) return `${y}-02-29`;
  }
}

/** 造出来的答复不是在哪次谈话里记的，会话号都写成这一个。 */
const NO_SESSION = '00000000-0000-0000-0000-000000000000';

/** 都归第一位客户经理。持有、触达、交易记录的主键接在 after 后面，也从 900000001 起。再装一批时，换一个没有用过的。 */
export async function insertGolden(client: Client, customers: GoldenCustomer[], after = 900_000_000): Promise<void> {
  let [holdingId, contactId, txnId] = [after, after, after];
  for (const c of customers) {
    await client.query('INSERT INTO customer VALUES ($1, $2, $3, $4, $5, $6, $7)', [c.id, c.birthDate, c.openDate, c.riskLevel, c.marketingOptOut, c.assessedOn, FIRST_MANAGER]);
    for (const h of c.holdings) {
      await client.query('INSERT INTO holding VALUES ($1, $2, $3, $4, $5)', [++holdingId, c.id, productIds(h.productClass)[0], h.amount, h.maturityDate ?? null]);
    }
    for (const t of c.contacts) {
      await client.query('INSERT INTO contact VALUES ($1, $2, $3, $4, $5)', [++contactId, c.id, t.channel, t.date, t.connected ?? true]);
    }
    for (const t of c.txns) {
      await client.query('INSERT INTO txn VALUES ($1, $2, $3, $4, $5)', [++txnId, c.id, t.date, t.amount, t.kind]);
    }
    for (const a of c.assets) {
      await client.query('INSERT INTO asset_monthly VALUES ($1, $2, $3)', [c.id, a.month, a.avgAum]);
    }
    for (const a of c.answers) {
      await client.query(
        `INSERT INTO feedback (customer_id, session_id, campaign, rule_id, rule_version, outcome, feedback_date) VALUES ($1, $2, $3, 'R-0', 0, $4, $5)`,
        [c.id, NO_SESSION, a.campaign, a.outcome, a.date]);
    }
  }
}
