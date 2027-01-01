import { beforeAll, describe, expect, test } from 'vitest';
import { connect } from '../../src/db/client.ts';
import { loadBindings, type TableBinding } from '../../src/semantic/bindings.ts';
import { loadCampaigns, type Campaign } from '../../src/semantic/campaigns.ts';
import { loadConstraints } from '../../src/semantic/constraints.ts';
import { loadSemantics } from '../../src/semantic/semantics.ts';
import { findTerms, loadVocabulary, type Vocabulary } from '../../src/semantic/vocabulary.ts';
import { FIXTURE, toJson } from '../fixtures.ts';
import { ORACLE } from '../oracle.ts';

let vocabulary: Vocabulary;
let campaigns: Campaign[];
let bindings: TableBinding[];

beforeAll(async () => {
  [vocabulary, campaigns, bindings] = await Promise.all([loadVocabulary(), loadCampaigns(), loadBindings()]);
});

test('单元测试用的快照和本体一致。本体改了就用 vitest -u 更新', async () => {
  await expect(toJson(await loadSemantics())).toMatchFileSnapshot(FIXTURE);
});

describe('类闭包', () => {
  test('产品：直接和间接的下级都在，含自己', () => {
    expect(vocabulary.classes.get('Product')!.descendants).toEqual([
      'BondFund', 'CashManagementProduct', 'CoBrandedCreditCard', 'CreditCard', 'DemandDeposit', 'FixedIncomePlusProduct', 'Fund', 'GoldCreditCard', 'HybridFund',
      'InstallmentDeposit', 'LumpSumDeposit', 'MoneyMarketFund', 'NegotiableCertificateOfDeposit', 'PensionTargetFund', 'PensionWealthProduct', 'PlatinumCreditCard',
      'Product', 'StandardCreditCard', 'TimeDeposit', 'WealthProduct',
    ]);
    expect(vocabulary.classes.get('TimeDeposit')!.descendants).toEqual(['InstallmentDeposit', 'LumpSumDeposit', 'NegotiableCertificateOfDeposit', 'TimeDeposit']);
    expect(vocabulary.classes.get('LumpSumDeposit')!.ancestors).toEqual(['LumpSumDeposit', 'Product', 'TimeDeposit']);
  });

  test('活动：养老类往上两级到营销活动', () => {
    expect(vocabulary.classes.get('PensionCampaign')!.ancestors).toEqual(['Campaign', 'PensionCampaign', 'WealthCampaign']);
  });

  test('12 个具名客群各有口径文件。活期资金客户的门槛还没有定，只有名称', () => {
    const segments = [...vocabulary.classes.values()].filter((c) => c.definedIn !== null);
    expect(segments.map((c) => [c.name, c.label])).toEqual([
      ['AffluentCustomer', '财富客户'], ['CreditCardHolder', '信用卡持卡客户'], ['DormantCustomer', '睡眠客户'], ['FundCustomer', '基金客户'], ['HighFrequencySpender', '高频消费客户'],
      ['NearMaturityTimeDepositCustomer', '临期定存客户'], ['NearRetirementCustomer', '临近退休客户'], ['NewCustomer', '新客户'], ['PayrollCustomer', '代发工资客户'],
      ['SeniorCustomer', '长辈客户'], ['WealthProductMaturityCustomer', '理财到期客户'], ['YoungCustomer', '年轻客户'],
    ]);
    expect(vocabulary.classes.get('DemandDepositCustomer')).toMatchObject({ label: '活期资金客户', definedIn: null });
  });
});

describe('按中文说法找词汇', () => {
  test.each([
    ['定期存款', 'TimeDeposit'], ['定存', 'TimeDeposit'], ['定期', 'TimeDeposit'], ['理财', 'WealthProduct'],
    ['风险承受能力', 'riskLevel'], ['周岁', 'age'], ['代发客户', 'PayrollCustomer'], ['代发工资', 'PayrollTxn'], ['外呼', 'PhoneChannel'],
  ])('%s → %s', (phrase, name) => {
    expect(findTerms(vocabulary, phrase).map((t) => t.name)).toEqual([name]);
  });

  test('本体里没有的说法找不到', () => {
    expect(findTerms(vocabulary, '家庭总资产')).toEqual([]);
  });

  test('同一个说法不会对到两个词汇', () => {
    // 两个属性共用的取值是同一个词汇
    const terms = [...vocabulary.classes.values(), ...vocabulary.properties.values(), ...new Map(vocabulary.enumValues.map((e) => [e.name, e])).values()];
    const phrases = terms.flatMap((t) => [t.label, ...t.synonyms]);
    expect(phrases.filter((p, i) => phrases.indexOf(p) !== i)).toEqual([]);
  });
});

describe('属性', () => {
  test('有绑定的属性都在本体里，定义域就是它绑定的那个类', () => {
    for (const b of bindings) {
      for (const name of [...b.columns.keys(), ...b.links.keys()]) {
        expect(vocabulary.properties.get(name)?.domain, name).toBe(b.class);
      }
    }
  });

  test('没有绑定的业务属性，要么是某个有绑定属性的反方向，要么派生自有绑定的属性', () => {
    const bound = new Set(bindings.flatMap((b) => [...b.columns.keys(), ...b.links.keys()]));
    const boundClasses = new Set(bindings.map((b) => b.class));
    const loose = [...vocabulary.properties.values()]
      .filter((p) => boundClasses.has(p.domain ?? '') && !bound.has(p.name))
      .filter((p) => !bound.has(p.inverseOf ?? '') && !bound.has(p.derived?.from ?? ''));
    expect(loose.map((p) => p.name)).toEqual(['contactableFor', 'suitableFor']); // 由规则推出
  });

  test('派生属性和它的基础属性属于同一个类', () => {
    const derived = [...vocabulary.properties.values()].filter((p) => p.derived !== null);
    expect(derived.map((p) => p.name)).toEqual(['age', 'daysSinceAnswer', 'daysSinceContact', 'daysSinceOpen', 'daysSinceTxn', 'daysToMaturity', 'monthsAgo', 'yearsSinceAssessment']);
    for (const p of derived) expect(vocabulary.properties.get(p.derived!.from)!.domain, p.name).toBe(p.domain);
  });

  test('枚举：shapes.ttl 允许的每个取值都有标签，没有多余的标签', async () => {
    const allowed = (await loadConstraints()).flatMap((c) => (c.oneOf ?? []).map((code) => `${c.property}=${code}`));
    expect(vocabulary.enumValues.map((e) => `${e.property}=${e.code}`).sort()).toEqual(allowed.sort());
  });
});

describe('活动事实', () => {
  test('20 个活动都能查出来，和手写 SQL 那份清单一致', () => {
    expect(campaigns).toHaveLength(20);
    expect(campaigns.map((c) => c.name)).toEqual(Object.keys(ORACLE).sort());
  });

  test('养老理财体验周的全部事实，连同从两级上级类继承到的策略', () => {
    expect(campaigns.find((c) => c.name === 'PensionWeek')).toEqual({
      name: 'PensionWeek',
      label: '养老理财体验周',
      class: 'PensionCampaign',
      minRiskLevel: 2,
      benefit: '认购指定养老理财产品免收认购费，并赠送一次一对一养老规划咨询',
      mandatoryDisclosure: '理财非存款，产品有风险，投资须谨慎。',
      priority: 90,
      exclusiveGroup: 'maturing_deposit',
      sells: ['养老理财二年', '养老理财五年'],
      quota: null,
      notAlongside: [],
      validFrom: '2026-12-01',
      validTo: '2027-01-31',
      definedIn: 'rules/campaigns/pension_week.yaml',
      policies: [
        { name: 'CampaignContactPolicy', label: '所有活动的联系限制', appliesTo: 'Campaign', definedIn: 'rules/policies/campaign.yaml' },
        { name: 'WealthContactPolicy', label: '理财类频控', appliesTo: 'WealthCampaign', definedIn: 'rules/policies/wealth_campaign.yaml' },
        { name: 'WealthSuitabilityPolicy', label: '理财类适当性', appliesTo: 'WealthCampaign', definedIn: 'rules/policies/wealth_suitability.yaml' },
      ],
    });
  });

  test.each([
    ['WealthCampaign', ['CampaignContactPolicy', 'WealthContactPolicy', 'WealthSuitabilityPolicy']],
    ['PensionCampaign', ['CampaignContactPolicy', 'WealthContactPolicy', 'WealthSuitabilityPolicy']],
    ['FundCampaign', ['CampaignContactPolicy', 'WealthContactPolicy', 'WealthSuitabilityPolicy']],
    ['DepositCampaign', ['CampaignContactPolicy', 'DepositContactPolicy']],
    ['CardCampaign', ['CampaignContactPolicy', 'CardContactPolicy', 'CardSuitabilityPolicy']],
    ['ServiceCampaign', ['CampaignContactPolicy']],
  ])('%s 的活动继承到的策略', (cls, policies) => {
    const own = campaigns.filter((c) => c.class === cls);
    expect(own.length).toBeGreaterThan(0);
    for (const c of own) expect(c.policies.map((p) => p.name), c.name).toEqual(policies);
  });

  test('理财类活动都写了最低风险等级，适当性策略要用', () => {
    const wealth = campaigns.filter((c) => vocabulary.classes.get(c.class)!.ancestors.includes('WealthCampaign'));
    expect(wealth).toHaveLength(7);
    expect(wealth.filter((c) => c.minRiskLevel === null).map((c) => c.name)).toEqual([]);
  });

  test('互斥组至少有两个活动，只有一个就是写错了组名', () => {
    const groups = campaigns.map((c) => c.exclusiveGroup).filter((g) => g !== null);
    for (const g of new Set(groups)) expect(groups.filter((x) => x === g).length, g).toBeGreaterThan(1);
  });

  test('合成数据的基准日落在每个活动的有效期内', async () => {
    const db = await connect();
    const { as_of: asOf } = (await db.query<{ as_of: string }>('SELECT as_of FROM app.dataset_info')).rows[0]!;
    await db.end();
    expect(campaigns.filter((c) => asOf < c.validFrom || asOf > c.validTo).map((c) => c.name)).toEqual([]);
  });
});
