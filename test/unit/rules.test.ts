// 第 8.1 节的检查：现有口径全部通过；改错一处，报错说得出文件、行、条件的位置和原因。
import { describe, expect, test } from 'vitest';
import { compileRules } from '../../src/rules/compile.ts';
import { parseRules, RuleProblems } from '../../src/rules/load.ts';
import { readSemantics, readTree } from '../fixtures.ts';

const semantics = readSemantics();
const rules = readTree('rules', 'functions');
const docs = readTree('campaign_docs');

const PENSION = 'rules/campaigns/pension_week.yaml';
const INSTALLMENT = 'rules/campaigns/card_installment.yaml';
const IDLE_CASH = 'rules/campaigns/idle_cash_to_wealth.yaml';
const SENIOR = 'rules/campaigns/senior_deposit_care.yaml';
const PAYROLL = 'rules/segments/payroll.yaml';
const WEALTH_POLICY = 'rules/policies/wealth_suitability.yaml';
const DEPOSIT_POLICY = 'rules/policies/deposit_campaign.yaml';
const CAMPAIGN_POLICY = 'rules/policies/campaign.yaml';
const INVITE = 'rules/campaigns/affluent_wealth_invite.yaml';
const LARGE = 'rules/campaigns/large_certificate.yaml';
const CARD_POLICY = 'rules/policies/card_suitability.yaml';

/** 有问题时返回“行 位置 原因”，没有问题时是空的。只列第一个出问题的文件以外的文件名。 */
function problemsOf(files: Record<string, string>, file: string): string[] {
  try {
    compileRules(parseRules(files), semantics, docs);
    return [];
  } catch (e) {
    if (!(e instanceof RuleProblems)) throw e;
    return e.problems.map((p) => [p.file === file ? '' : p.file, p.line, p.at, p.message].filter((x) => x !== '' && x !== null).join(' '));
  }
}

test('现有的 20 个活动、12 个客群、6 条策略全部通过', () => {
  const compiled = compileRules(parseRules(rules), semantics, docs);
  expect([compiled.campaigns.length, compiled.segments.length, semantics.policies.length]).toEqual([20, 12, 6]);
});

type Case = [what: string, file: string, from: string, to: string, ...problems: string[]];

describe('结构不对', () => {
  test.each<Case>([
    ['YAML 语法错', PENSION, 'when:', 'when: [',
      '8 YAML 写法有错：Block collections are not allowed within flow collections',
      '10 YAML 写法有错：Flow sequence in block collection must be sufficiently indented and end with a ]'],
    ['多了字段', PENSION, 'version: 1', 'version: 1\nowner: me', '1 出现未知的键(key): "owner"'],
    ['少了字段', PENSION, 'subject: Customer\n', '', '1 subject 无效输入：期望 "Customer"'],
    ['编号格式不对', PENSION, 'rule: R-12', 'rule: P-12', '1 rule 要写成 R-<数字>'],
    ['没有这个比较符', PENSION, 'op: ">="', 'op: "=>"', '8 when.all[0].op 无效选项：期望以下之一 "="|"!="|"<"|"<="|">"|">="|"between"|"in"'],
    ['没有写常量', PENSION, ', value: 55', '', '8 when.all[0] value 和 value_from 要写一个，也只能写一个'],
    ['日期不存在', PENSION, 'to: 2027-01-31', 'to: 2027-02-30', '4 effective.to 无效ISO日期'],
    ['聚合里的字段拼错', IDLE_CASH, 'function: demand_deposit_total, op: ">=", value: 100000', 'sum: {lnk: holds, path: amount, where: {all: [{path: ofProduct, is_a: DemandDeposit}]}, op: ">=", value: 100000}',
      '8 when.all[0].sum.link 无效输入：期望 string，实际接收 undefined', '8 when.all[0].sum 出现未知的键(key): "lnk"'],
    ['一组条件是空的', PAYROLL, 'all:\n            - {path: kind, op: "=", value: payroll}\n            - {path: daysSinceTxn, op: "<", value: 60}', 'all: []',
      '9 when.all[0].exists.where.all 数值过小：期望 array >=1 项'],
  ])('%s', (_what, file, from, to, ...problems) => check(file, from, to, problems));
});

describe('名字、类型和本体对不上', () => {
  test.each<Case>([
    ['本体里没有', PENSION, 'path: age', 'path: ageing', '8 when.all[0].path 本体里没有属性 ageing'],
    ['是别的对象的属性', PENSION, 'path: age', 'path: channel', '8 when.all[0].path channel（触达渠道）是触达记录的属性，这里的对象是客户'],
    ['没有绑定到数据', PENSION, 'path: age', 'path: suitableFor', '8 when.all[0].path suitableFor（适合的活动）没有绑定到数据，不能写进条件'],
    ['常量类型不对', PENSION, 'value: 55', 'value: "55"', '8 when.all[0].value "55" 不对，要写整数'],
    ['周岁不是整数', PENSION, 'value: 55', 'value: 55.5', '8 when.all[0].value 55.5 不对，要写整数'],
    ['单值比较给了列表', PENSION, 'value: 55', 'value: [55, 60]', '8 when.all[0].op between 和 in 要配一个列表，其余的配单个值'],
    ['区间写反', PENSION, 'op: ">=", value: 55', 'op: between, value: [60, 55]', '8 when.all[0].value between 要写成 [小, 大] 两个值'],
    ['枚举里没有的取值', PAYROLL, 'value: payroll', 'value: salary', '10 when.all[0].exists.where.all[0].value 没有 salary 这个取值，可以写 card_spend、fund_purchase、payroll、transfer'],
    ['超出数据的取值范围', SENIOR, 'value: 1,', 'value: 9,', '9 when.any[1].value 9 超出了范围，最小是 1，最大是 5'],
    ['折算出的日期太远', PENSION, 'op: ">=", value: 55', 'op: between, value: [55, 9999]', '8 when.all[0].value 9999 超出了范围，最小是 -1000，最大是 1000'],
    ['给枚举比大小', PAYROLL, 'op: "=", value: payroll', 'op: ">", value: payroll', '10 when.all[0].exists.where.all[0].op 取值是字符串，只能用 =、!=、in'],
    ['没有这个客群', PENSION, 'NearMaturityTimeDepositCustomer', 'NearMaturity', '9 when.all[1].is_a 本体里没有类 NearMaturity'],
    ['把产品类当客群', PENSION, 'NearMaturityTimeDepositCustomer', 'TimeDeposit', '9 when.all[1].is_a TimeDeposit（定期存款）不是具名客群。限定产品要写 {path: ofProduct, is_a: …}'],
    ['产品不可能是活动类', INSTALLMENT, 'is_a: CreditCard', 'is_a: CardCampaign', '12 when.all[0].exists.where.all[0].is_a ofProduct（所持产品）指向的对象不会是 CardCampaign'],
    ['link 不是关联', INSTALLMENT, 'link: holds', 'link: age', '9 when.all[0].exists.link age（年龄）不指向别的对象，不能当 link'],
    ['方向反了', PAYROLL, 'link: hasTransaction', 'link: transactionOf', '7 when.all[0].exists.link transactionOf（交易客户）是交易流水的属性，这里的对象是客户'],
    ['从关联记录又绕回客户', INSTALLMENT, '{path: ofProduct, is_a: CreditCard}', '{exists: {link: heldBy, where: {all: [{path: age, op: ">", value: 1}]}}}',
      '12 when.all[0].exists.where.all[0].exists.link heldBy（持有人）又回到了客户，客户自己的条件直接写在最外层'],
    ['日期不能求和', INSTALLMENT, 'function: card_spend_total, with: {days: 30}, op: ">=", value: 5000', 'sum: {link: hasTransaction, path: txnDate, where: {all: [{path: daysSinceTxn, op: "<", value: 30}]}, op: ">=", value: 5000}',
      '14 when.all[1].sum.path txnDate（交易日期）不能用在 sum 里'],
    ['聚合放进了 where', INSTALLMENT, '{path: ofProduct, is_a: CreditCard}', '{count: {link: heldBy, where: {all: [{path: age, op: ">", value: 1}]}, op: ">", value: 1}}',
      '12 when.all[0].exists.where.all[0].count count 只能直接写在客户这一层，不能放进 where',
      '12 when.all[0].exists.where.all[0].count.link heldBy（持有人）又回到了客户，客户自己的条件直接写在最外层'],
  ])('%s', (_what, file, from, to, ...problems) => check(file, from, to, problems));
});

describe('value_from', () => {
  test.each<Case>([
    ['活动口径里不能用', PENSION, 'value: 55', 'value_from: campaign.minRiskLevel', '8 when.all[0].value_from value_from 只能用在策略里'],
    ['活动没有这个属性', WEALTH_POLICY, 'campaign.minRiskLevel', 'campaign.minAge', '8 unless.any[0].value_from 本体里活动没有 minAge 这个属性'],
    ['有的活动没有写这个值', DEPOSIT_POLICY, '    - {function:', '    - {path: riskLevel, op: "<", value_from: campaign.minRiskLevel}\n    - {function:',
      ...['LargeCertificate', 'NewCustomerDeposit', 'PayrollTimeDeposit', 'SeniorDepositCare', 'TimeDepositRenewal']
        .map((c) => `8 unless.any[0].value_from 活动 ${c} 没有写 minRiskLevel，这条策略对它生效，要用到`)],
    ['campaign 前后多了字', CAMPAIGN_POLICY, 'value_from: campaign}', 'value_from: campaigns}', '13 unless.any[1].exists.where.all[0].value_from 要写成 campaign 或者 campaign.<属性>'],
    ['和活动比，不能取反', CAMPAIGN_POLICY, 'op: "=", value_from: campaign}', 'op: "!=", value_from: campaign}', '13 unless.any[1].exists.where.all[0].op 和活动比，只能用 ='],
    ['指向活动的属性和活动的事实比', CAMPAIGN_POLICY, 'value_from: campaign}', 'value_from: campaign.quota}',
      '13 unless.any[1].exists.where.all[0].value_from answerAbout（答复的活动）指向活动。和正在判断的那个活动比，写成 value_from: campaign；和指定的活动比，写成 value: <活动的英文名>'],
    ['不指向活动的属性和活动比', CAMPAIGN_POLICY, '{path: age, op: "<", value: 18}', '{path: age, op: "=", value_from: campaign}',
      '16 unless.any[2].value_from campaign 是正在判断的那个活动，只能和指向活动的属性比。要用它的一项事实，写成 campaign.<属性>'],
    ['指向产品的属性和活动比', CAMPAIGN_POLICY, '{path: age, op: "<", value: 18}', '{exists: {link: holds, where: {all: [{path: ofProduct, op: "=", value_from: campaign}]}}}',
      '16 unless.any[2].exists.where.all[0].value_from campaign 是正在判断的那个活动，只能和指向活动的属性比。要用它的一项事实，写成 campaign.<属性>'],
    ['活动口径里不能和活动比', INSTALLMENT, '    - {function: card_spend_total', '    - {exists: {link: hasAnswer, where: {all: [{path: answerAbout, op: "=", value_from: campaign}]}}, quote: "最近 30 天的信用卡消费合计达到 5,000 元"}\n    - {function: card_spend_total',
      '14 when.all[1].exists.where.all[0].value_from value_from 只能用在策略里'],
  ])('%s', (_what, file, from, to, ...problems) => check(file, from, to, problems));
});

/** 分期活动多写一条：答复过另一个活动。 */
const ANSWERED = '    - {exists: {link: hasAnswer, where: {all: [{path: answerAbout, op: "=", value: LargeCertificate}]}}, quote: "最近 30 天的信用卡消费合计达到 5,000 元"}\n';
const asked: Record<string, string> = { ...rules, [INSTALLMENT]: rules[INSTALLMENT]!.replace('    - {function: card_spend_total', (line) => ANSWERED + line) };

describe('指向活动的属性和指定的活动比', () => {
  test.each<Case>([
    ['不是活动', CAMPAIGN_POLICY, 'value_from: campaign}', 'value: PensionMonth}', '13 unless.any[1].exists.where.all[0].value 本体里没有活动 PensionMonth'],
    ['写了中文名', CAMPAIGN_POLICY, 'value_from: campaign}', 'value: 养老理财体验周}', '13 unless.any[1].exists.where.all[0].value 本体里没有活动 养老理财体验周'],
    ['写了活动类', CAMPAIGN_POLICY, 'value_from: campaign}', 'value: WealthCampaign}', '13 unless.any[1].exists.where.all[0].value 本体里没有活动 WealthCampaign'],
    ['不能取反', CAMPAIGN_POLICY, 'op: "=", value_from: campaign}', 'op: "!=", value: PensionWeek}', '13 unless.any[1].exists.where.all[0].op 和活动比，只能用 ='],
    ['不能写几个', CAMPAIGN_POLICY, 'op: "=", value_from: campaign}', 'op: in, value: [PensionWeek, LargeCertificate]}', '13 unless.any[1].exists.where.all[0].op 和活动比，只能用 ='],
  ])('%s', (_what, file, from, to, ...problems) => check(file, from, to, problems));

  test('活动口径、客群、策略里都能写', () => {
    const answered = '{exists: {link: hasAnswer, where: {all: [{path: answerAbout, op: "=", value: PensionWeek}]}}}';
    expect(problemsOf(asked, '')).toEqual([]);
    for (const file of [PAYROLL, CAMPAIGN_POLICY]) expect(problemsOf({ ...rules, [file]: rules[file]!.replace(/^ {4}- /m, (dash) => `${dash}${answered}\n${dash}`) }, file), file).toEqual([]);
  });

  test('指定的活动从本体里删了，说得出是哪一条在用它', () => {
    const { [LARGE]: _, ...rest } = asked;
    const without = { ...semantics, campaigns: semantics.campaigns.filter((c) => c.name !== 'LargeCertificate') };
    expect(() => compileRules(parseRules(rest), without)).toThrow(`${INSTALLMENT}:14  when.all[1].exists.where.all[0].value  本体里没有活动 LargeCertificate`);
  });
});

describe('不属于某客群', () => {
  test.each<Case>([
    ['没有这个客群', PENSION, 'is_a: NearMaturityTimeDepositCustomer', 'is_not_a: NearMaturity', '9 when.all[1].is_not_a 本体里没有类 NearMaturity'],
    ['不是具名客群', PENSION, 'is_a: NearMaturityTimeDepositCustomer', 'is_not_a: Customer', '9 when.all[1].is_not_a Customer（客户）不是具名客群。限定产品要写 {path: ofProduct, is_a: …}'],
    ['写在 where 里', INSTALLMENT, '{path: ofProduct, is_a: CreditCard}', '{is_not_a: PayrollCustomer}', '12 when.all[0].exists.where.all[0].is_not_a 客群只能用在客户这一层，不能放进 where'],
    ['和 path 写在一起', INSTALLMENT, '{path: ofProduct, is_a: CreditCard}', '{path: ofProduct, is_not_a: CreditCard}', '12 when.all[0].exists.where.all[0] 出现未知的键(key): "path"'],
  ])('%s', (_what, file, from, to, ...problems) => check(file, from, to, problems));

  test('活动口径、客群、策略里都能写', () => {
    expect(problemsOf({ ...rules, [PENSION]: rules[PENSION]!.replace('is_a: Near', 'is_not_a: Near') }, PENSION)).toEqual([]);
    for (const file of ['rules/segments/affluent.yaml', CAMPAIGN_POLICY]) {
      expect(problemsOf({ ...rules, [file]: rules[file]!.replace(/^ {4}- /m, (dash) => `${dash}{is_not_a: PayrollCustomer}\n${dash}`) }, file), file).toEqual([]);
    }
  });
});

describe('名单的排法、约好了可以放过的策略', () => {
  test.each<Case>([
    ['排法引用的函数没有', LARGE, 'order: {function: demand_deposit_total}', 'order: {function: demand_deposits}',
      '9 order.function functions/ 里没有 demand_deposits，可以写 average_assets、card_spend_count、card_spend_total、connected_calls、demand_deposit_total、phone_contacts、platinum_card_count'],
    ['排法少写了参数', INVITE, 'with: {months: 3}}', 'with: {}}', '9 order.with 缺参数 months（月数）'],
    ['排法的参数名字不对', INVITE, 'with: {months: 3}}', 'with: {days: 3}}', '9 order.with.days average_assets 没有参数 days', '9 order.with 缺参数 months（月数）'],
    ['排法的参数超出范围', INVITE, 'with: {months: 3}}', 'with: {months: 300}}', '9 order.with.months 300 超出了范围，最小是 1，最大是 6'],
    ['排法里写了门槛', LARGE, 'order: {function: demand_deposit_total}', 'order: {function: demand_deposit_total, op: ">", value: 1}', '9 order 出现未知的键(key): "op", "value"'],
    ['适合那一层的策略不能放过', CARD_POLICY, 'layer: suitability', 'layer: suitability\nwaived_by: appointment',
      '4 waived_by 只有能联系那一层（layer: contact）的策略可以放过，适合不适合不能因为约了时间就不看'],
    ['放过的情况只有一种', DEPOSIT_POLICY, 'waived_by: appointment', 'waived_by: manager', '9 waived_by 无效输入：期望 "appointment"'],
  ])('%s', (_what, file, from, to, ...problems) => check(file, from, to, problems));

  test('排法引用的函数算出来的是日期', () => {
    const last = rules['functions/card_spend_total.yaml']!.replace('card_spend_total', 'last_spend').replace('sum:', 'max:').replace('txnAmount', 'txnDate');
    const files = { ...rules, 'functions/last_spend.yaml': last, [LARGE]: rules[LARGE]!.replace('order: {function: demand_deposit_total}', 'order: {function: last_spend, with: {days: 30}}') };
    expect(problemsOf(files, LARGE)).toEqual(['9 order last_spend 算出来的不是数，不能用来排先后']);
  });
});

describe('和本体、活动文档互相对照', () => {
  test.each<Case>([
    ['超出活动有效期', PENSION, 'to: 2027-01-31', 'to: 2027-03-31', '4 effective 超出了活动的有效期 2026-12-01 至 2027-01-31'],
    ['编号重复', PENSION, 'rule: R-12', 'rule: R-13', '1 rule 编号 R-13 已经用过'],
    ['策略挂的类和本体不同', WEALTH_POLICY, 'applies_to: WealthCampaign', 'applies_to: Campaign', '2 applies_to 本体里这条策略挂在 WealthCampaign 上'],
    ['本体里没有这个活动', PENSION, 'campaign: PensionWeek', 'campaign: PensionMonth',
      '2 campaign 本体里没有活动 PensionMonth', '缺活动 PensionWeek 的口径，本体里它的 definedIn 指向这里'],
    ['缺引文', PENSION, ', quote: "年满 55 周岁"', '', '8 when.all[0] 缺 quote：活动口径的每一条都要有文档里的原句'],
    ['引文是空白', PENSION, 'quote: "年满 55 周岁"', 'quote: " "', '8 when.all[0].quote 不能是空白'],
    ['引文和文档差一个字', PENSION, '年满 55 周岁', '年满 50 周岁', '8 when.all[0].quote campaign_docs/pension_week.md 里找不到这句原文：年满 50 周岁'],
    ['没有这份文档', PENSION, 'campaign_docs/pension_week.md', 'campaign_docs/pension.md', '10 source.doc 没有 campaign_docs/pension.md 这份文档'],
    ['没有这一节', PENSION, '二、目标客群', '二、目标客户', '10 source.section campaign_docs/pension_week.md 里没有“二、目标客户”这一节'],
    ['客群里写了引文', PAYROLL, 'value: payroll}', 'value: payroll, quote: "代发"}', '10 when.all[0].exists.where.all[0].quote 只有活动口径能写 quote，这里没有可以核对的文档'],
  ])('%s', (_what, file, from, to, ...problems) => check(file, from, to, problems));

  test('引文跨行、空白不同也算找到', () => {
    const doc = 'campaign_docs/pension_week.md';
    const files = { ...docs, [doc]: docs[doc]!.replace('年满 55 周岁', () => '年满\n55  周岁') };
    expect(() => compileRules(parseRules(rules), semantics, files)).not.toThrow();
  });

  test.each([['客群', PAYROLL, 'PayrollCustomer'], ['活动', PENSION, 'PensionWeek'], ['策略', WEALTH_POLICY, 'WealthSuitabilityPolicy']])('缺%s文件', (kind, file, name) => {
    const { [file]: _, ...rest } = rules;
    expect(problemsOf(rest, file)).toEqual([`缺${kind} ${name} 的口径，本体里它的 definedIn 指向这里`]);
  });

  test('放错地方的文件不会被悄悄忽略', () => {
    expect(problemsOf({ ...rules, 'rules/notes.yaml': '' }, 'rules/notes.yaml')).toEqual(['口径文件要放在 rules/ 的 campaigns、segments、policies 下，扩展名是 .yaml']);
  });
});

test.each(['is_a', 'is_not_a'])('客群互相引用成环，写 %s 的也算', (key) => {
  // 让代发客户引用临期定存客户，临期定存客户又引用代发客户
  const files = {
    ...rules,
    [PAYROLL]: rules[PAYROLL]!.replace('  all:\n', `  all:\n    - {${key}: NearMaturityTimeDepositCustomer}\n`),
    'rules/segments/near_maturity_time_deposit.yaml': rules['rules/segments/near_maturity_time_deposit.yaml']!.replace('  all:\n', '  all:\n    - {is_a: PayrollCustomer}\n'),
  };
  expect(problemsOf(files, '')).toEqual([
    `rules/segments/payroll.yaml 6 when.all[0].${key} 客群引用成环：NearMaturityTimeDepositCustomer → PayrollCustomer → NearMaturityTimeDepositCustomer`,
  ]);
});

function check(file: string, from: string, to: string, problems: string[]): void {
  expect(rules[file]).toContain(from);
  expect(problemsOf({ ...rules, [file]: rules[file]!.replace(from, () => to) }, file)).toEqual(problems);
}
