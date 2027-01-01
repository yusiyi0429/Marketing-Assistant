// 本体平台：每样东西写在哪里、用在哪里，分布怎么分组、门槛画在哪里。不查业务数据。
import { describe, expect, test } from 'vitest';
import { stringify } from 'yaml';
import type { Ontology } from '../../src/api.ts';
import { definitionsOf } from '../../src/platform/definitions.ts';
import { cutsOf, evenBins, labelOf, type Bin } from '../../src/platform/spread.ts';
import { compileRules } from '../../src/rules/compile.ts';
import { generate } from '../../src/rules/generate.ts';
import { parseRules } from '../../src/rules/load.ts';
import { awayFrom, spaced } from '../../src/rules/readback.ts';
import { readSemantics, readTree } from '../fixtures.ts';

const semantics = readSemantics();
const files = readTree('ontology', 'rules', 'functions', 'actions');
const { enumValues } = semantics.vocabulary;
const defined = (written: typeof files) => definitionsOf(written, semantics, generate(compileRules(parseRules(written), semantics), enumValues, '2026-12-28').campaigns);
const { view, sites } = defined(files);
const named = <K extends 'classes' | 'properties' | 'relations' | 'functions' | 'policies' | 'campaigns' | 'actions'>(kind: K, name: string) =>
  (view[kind] as { name: string }[]).find((t) => t.name === name) as Ontology[K][number];

describe('定义', () => {
  test('一样不少，都找得到写在哪个文件的哪一行', () => {
    expect([view.classes.length, view.properties.length + view.relations.length]).toEqual([semantics.vocabulary.classes.size, semantics.vocabulary.properties.size]);
    expect([view.functions.length, view.policies.length, view.campaigns.length, view.actions.length]).toEqual([7, 6, 20, 5]);
    for (const { name, definition } of [...view.classes, ...view.properties, ...view.relations, ...view.functions, ...view.policies, ...view.campaigns, ...view.actions]) {
      expect(definition, name).not.toBeNull();
      const { file, line, text } = definition!;
      const written = files[file]!.split('\n').slice(line - 1).join('\n');
      expect(written.startsWith(text), `${name} 在 ${file}:${line}`).toBe(true);
      // 本体里的从名字写到句点，别的是整个文件
      expect(text).toMatch(file.endsWith('.ttl') ? new RegExp(`^:${name} [^]*\\.$`) : new RegExp(`^(segment|function|policy|campaign|action): ${name}$`, 'm'));
    }
  });

  test('注释里有句点的，也读到这一句结束', () => {
    expect(named('classes', 'Holding').definition).toEqual({
      file: 'ontology/bank.ttl', line: expect.any(Number),
      text: ':Holding      a owl:Class ; rdfs:label "持有记录"@zh ; :unit "笔"@zh ;\n    rdfs:comment "客户持有某个产品的一条记录。类层次挂在产品上，不挂在持有记录上。"@zh .',
    });
  });

  test('数据从哪里来', () => {
    const sourceOf = (kind: 'classes' | 'properties' | 'relations', ...names: string[]) => names.map((n) => named(kind, n).source);
    expect(sourceOf('classes', 'Holding', 'TimeDeposit', 'PayrollCustomer', 'CardCampaign', 'Policy')).toEqual(['表 holding', 'product.product_class', '由规则推出', 'ontology/campaigns.ttl', 'ontology/campaigns.ttl']);
    expect(sourceOf('properties', 'amount', 'daysToMaturity', 'benefit')).toEqual(['holding.amount', '由到期日换算', 'ontology/campaigns.ttl']);
    expect(sourceOf('relations', 'heldBy', 'holds', 'suitableFor', 'contactableFor')).toEqual(['holding.customer_id', 'holding.customer_id', '由规则推出', '由规则推出']);
  });

  test('上下级、单位、约束、取值', () => {
    expect(['LumpSumDeposit', 'TimeDeposit', 'Product', 'AffluentCustomer'].map((n) => named('classes', n).parent)).toEqual(['TimeDeposit', 'Product', null, 'Customer']);
    expect(['Customer', 'Contact', 'Product', 'Fund', 'FundCampaign'].map((n) => named('classes', n).unit)).toEqual(['人', '次', '个', '笔持有', '个活动']);
    expect(['riskLevel', 'amount', 'note'].map((n) => named('properties', n).limits)).toEqual([['可以是空的', '1 到 5'], ['必填', '不小于 0'], []]);
    expect(named('properties', 'channel').values.map((v) => v.label)).toEqual(['电话', '短信', '手机银行推送']);
    expect(named('classes', 'PayrollCustomer').conditions).toEqual(['近 60 天内有代发工资入账']);
  });

  test('策略写成放行的条件。门槛取自活动的，说是哪个活动事实', () => {
    expect(named('policies', 'WealthSuitabilityPolicy').conditions).toEqual(['风险等级不低于活动的最低风险等级', '距测评年数低于 1 年', '年龄不低于 18 周岁']);
    expect(named('policies', 'CampaignContactPolicy').conditions).toEqual(['未谢绝营销', '近 90 天内没有对这个活动的采纳或婉拒', '年龄不低于 18 周岁']);
    expect(named('policies', 'CardSuitabilityPolicy').conditions).toEqual(['年龄不低于 18 周岁', '年龄不高于 60 周岁']);
    expect(named('policies', 'CardContactPolicy').conditions).toEqual(['近 30 天内接通的电话触达少于 2 次']);
  });

  test('每条策略属于哪一层。以前的发布没有写，两种情况都拦', () => {
    expect(Object.fromEntries(view.policies.map((p) => [p.name, p.layer]))).toEqual({
      WealthSuitabilityPolicy: 'suitability', CardSuitabilityPolicy: 'suitability',
      CampaignContactPolicy: 'contact', WealthContactPolicy: 'contact', DepositContactPolicy: 'contact', CardContactPolicy: 'contact',
    });
    const before = defined(Object.fromEntries(Object.entries(files).map(([file, text]) => [file, file.startsWith('rules/policies/') ? text.replace(/^(layer|waived_by): .*\n/gm, '') : text])));
    expect(before.view.policies.map((p) => p.layer)).toEqual(Array(6).fill(null));
  });

  test('动作要填什么、写哪几列、写进去的谁在读', () => {
    const optOut = named('actions', 'opt_out');
    expect([optOut.assistant, optOut.params, optOut.requires]).toEqual([true, [{ label: '客户原话', optional: false, choices: [] }], ['这位客户已经登记过谢绝营销']]);
    expect(optOut.writes).toEqual([{ kind: 'update', class: 'Customer', when: null, set: [{ property: 'marketingOptOut', column: 'customer.marketing_opt_out', value: '是' }] }]);
    expect(optOut.readers).toEqual({ functions: [], segments: [], policies: ['CampaignContactPolicy'], campaigns: [], actions: [] });
    expect(named('actions', 'log_contact').readers).toEqual({
      functions: ['connected_calls', 'phone_contacts'], segments: [], policies: ['WealthContactPolicy', 'DepositContactPolicy', 'CardContactPolicy'], campaigns: ['WealthCheckup'], actions: [],
    });
    expect(named('actions', 'log_contact').requires).toEqual(['不是主动联系', '这次谈话已经登记过联系']);
    // 选了活动才写的那一条，说得出是哪一项
    expect(named('actions', 'schedule_contact').writes.map((w) => [w.class, w.when])).toEqual([['Appointment', null], ['Feedback', '活动']]);
    expect(named('actions', 'schedule_contact').writes[0]!.set.find((s) => s.property === 'appointmentKind')!.value).toBe('这次谈话是哪一种');
    // 只在客户来问时用的，三样需要写明从谈话里取，产品写的是编号那一列
    const inquiry = named('actions', 'log_inquiry');
    expect(inquiry.requires).toEqual(['不是客户来问', '这款产品不能卖给这位客户']);
    expect(inquiry.params).toEqual([{ label: '产品', optional: true, choices: [] }, { label: '咨询的答复', optional: false, choices: ['约时间', '再想想', '想买'] }]);
    expect(Object.fromEntries(inquiry.writes[0]!.set.map((s) => [s.column, s.value]))).toMatchObject({
      'inquiry.amount': '这次谈话里填的多少钱', 'inquiry.needed_in': '这次谈话里填的多久要用', 'inquiry.fluctuation': '这次谈话里填的能接受的波动', 'inquiry.product_id': '产品', 'inquiry.answer': '咨询的答复',
    });
    // 反馈现在没有规则读
    expect(Object.values(named('actions', 'log_feedback').readers).flat()).toEqual([]);
  });
});

describe('改了会动到谁', () => {
  const toOf = (name: string) => view.flow.filter((f) => f.from === name).map((f) => f.to).sort();
  const fromOf = (name: string) => view.flow.filter((f) => f.to === name).map((f) => f.from).sort();

  test('只写直接的一步：隔着函数的连到函数，隔着客群的连到客群', () => {
    expect(fromOf('average_assets')).toEqual(['MonthlyAsset', 'monthsAgo']);
    expect(fromOf('AffluentCustomer')).toEqual(['average_assets']);
    expect(toOf('AffluentCustomer')).toEqual(['AffluentWealthInvite', 'PlatinumUpgrade']);
    expect(fromOf('PlatinumUpgrade').filter((name) => !name.endsWith('Policy') && !/.CreditCard$/.test(name))).toEqual(['AffluentCustomer', 'CreditCard', 'Holding', 'Product', 'platinum_card_count']);
    // 名单照它排先后，也算直接用到
    expect(toOf('average_assets')).toEqual(['AffluentCustomer', 'AffluentWealthInvite']);
    expect(fromOf('WealthContactPolicy')).toEqual(['connected_calls']);
  });

  test('普通属性算用到它的类；换算写成类到换算、换算到用它的两步', () => {
    expect(fromOf('WealthSuitabilityPolicy')).toEqual(['Customer', 'age', 'yearsSinceAssessment']); // 风险等级是客户的普通属性
    expect(fromOf('CardSuitabilityPolicy')).toEqual(['age']);
    for (const p of view.properties) expect(fromOf(p.name), p.name).toEqual(p.derivedFrom === null ? [] : [p.of]);
  });

  test('说到定期存款，它的下级也算；旁边的产品类不算', () => {
    const users = ['NearMaturityTimeDepositCustomer', 'NewCustomerDeposit', 'PayrollTimeDeposit'];
    expect(['TimeDeposit', 'LumpSumDeposit', 'InstallmentDeposit'].map(toOf)).toEqual([users, users, users]);
    expect(fromOf('demand_deposit_total')).toEqual(['DemandDeposit', 'Holding', 'Product']);
  });

  test('策略连到管着的每个活动，活动不连到活动类；一直往右，只有客群引用客群的在同一列，没有写重的', () => {
    for (const { name, campaigns } of view.policies) expect(toOf(name), name).toEqual(campaigns.toSorted());
    for (const { name } of view.campaigns) expect(toOf(name), name).toEqual([]);
    const columns = [
      view.classes.filter((c) => c.conditions.length === 0), view.properties.filter((p) => p.derivedFrom !== null), view.functions, view.classes.filter((c) => c.conditions.length > 0), view.policies, view.campaigns,
    ].map((terms) => terms.map((t) => t.name));
    const columnOf = (name: string) => columns.findIndex((names) => names.includes(name));
    for (const { from, to } of view.flow) expect(columnOf(from), `${from} → ${to}`).toBeGreaterThanOrEqual(0);
    expect(view.flow.filter(({ from, to }) => columnOf(to) <= columnOf(from)).map((f) => [f.from, f.to]).sort()).toEqual([['CreditCardHolder', 'HighFrequencySpender'], ['NearMaturityTimeDepositCustomer', 'NearRetirementCustomer']]);
    expect(columnOf('CreditCardHolder')).toBe(columnOf('NearRetirementCustomer'));
    expect(new Set(view.flow.map((f) => `${f.from} ${f.to}`)).size).toBe(view.flow.length);
  });

  test('每张表接到哪些类：类名取自一列的，下级都在里面', () => {
    expect(view.tables.map((t) => t.name).sort()).toEqual(semantics.bindings.map((b) => b.table).sort());
    expect(view.tables.find((t) => t.name === 'last_answer')!.classes).toEqual(['Answer']);
    expect(view.tables.find((t) => t.name === 'product')!.classes).toEqual(view.classes.filter((c) => semantics.vocabulary.classes.get(c.name)!.ancestors.includes('Product')).map((c) => c.name));
  });
});

describe('门槛', () => {
  const AFFLUENT = 'rules/segments/affluent.yaml';
  const gateWith = (from: string, to: string) => defined({ ...files, [AFFLUENT]: files[AFFLUENT]!.replace(from, () => to) }).view.classes.find((c) => c.name === 'AffluentCustomer')!.gate;
  const LINE = '{function: average_assets, with: {months: 3}, op: ">=", value: 500000}';

  test('只有一条汇总和一个数比大小的客群才有', () => {
    expect(Object.fromEntries(view.classes.filter((c) => c.gate !== null).map((c) => [c.name, c.gate]))).toEqual({
      AffluentCustomer: { phrase: '近 3 个整月的月日均资产平均不低于', value: 500_000, scale: 10_000, unit: '万元' },
      HighFrequencySpender: { phrase: '近 30 天内信用卡消费不少于', value: 5, scale: 1, unit: '笔' },
    });
  });

  test('一万以下说元，次数说次；别的条件照留', () => {
    expect(gateWith('500000', '8000')).toMatchObject({ value: 8_000, scale: 1, unit: '元' });
    expect(gateWith(LINE, '{function: connected_calls, with: {days: 30}, op: "<", value: 3}')).toEqual({ phrase: '近 30 天内接通的电话触达少于', value: 3, scale: 1, unit: '次' });
    expect(gateWith(LINE, `{path: age, op: ">=", value: 30}\n    - ${LINE}`)).toMatchObject({ value: 500_000 });
  });

  test.each([
    ['两条都能挪', `${LINE}\n    - {function: connected_calls, with: {days: 30}, op: "<", value: 3}`],
    ['等于一个数', '{function: platinum_card_count, op: "=", value: 1}'],
    ['写在“或”里', `any:\n        - ${LINE}\n        - {path: age, op: ">=", value: 60}`],
    ['数是 0', '{function: platinum_card_count, op: "<=", value: 0}'],
  ])('%s的没有', (_what, line) => {
    expect(gateWith(LINE, line)).toBeNull();
  });
});

describe('用在哪里', () => {
  /** 照文件里写的字找，和编译出来的比：直接写着的，隔着函数和客群的。 */
  const written = (directory: string, words: string[]) =>
    Object.entries(files).filter(([file, text]) => file.startsWith(directory) && words.some((word) => new RegExp(`\\b${word}\\b`).test(text)));
  test.each<[string, string[], string[]]>([
    ['Holding', ['holds', 'demand_deposit_total'], ['CreditCardHolder', 'FundCustomer', 'HighFrequencySpender', 'NearMaturityTimeDepositCustomer', 'NearRetirementCustomer', 'WealthProductMaturityCustomer']],
    ['Contact', ['hasContact', 'phone_contacts', 'connected_calls'], []],
    ['Transaction', ['hasTransaction', 'card_spend_count', 'card_spend_total'], ['DormantCustomer', 'HighFrequencySpender', 'PayrollCustomer']],
    ['MonthlyAsset', ['hasMonthlyAsset', 'average_assets'], ['AffluentCustomer']],
    ['CreditCard', ['CreditCard'], ['CreditCardHolder', 'HighFrequencySpender']],
    ['LumpSumDeposit', ['LumpSumDeposit', 'TimeDeposit'], ['NearMaturityTimeDepositCustomer', 'NearRetirementCustomer']], // 说到定期存款，整存整取也算
  ])('%s，函数和客群展开以后再算', (name, words, segments) => {
    const { usage } = named('classes', name);
    const nameIn = ([, text]: [string, string]) => /^(?:segment|policy|campaign): (\w+)$/m.exec(text)![1]!;
    expect(usage.segments.toSorted()).toEqual(segments);
    expect(usage.campaigns.toSorted()).toEqual(written('rules/campaigns/', [...words, ...segments]).map(nameIn).sort());
    expect(usage.policies.toSorted()).toEqual(written('rules/policies/', [...words, ...segments]).map(nameIn).sort());
  });

  test('口径的条件里每一处引用函数的都在，回读和那一条条件一样。名单的排法不是条件，不算', () => {
    const inFiles = Object.entries(files).filter(([file]) => file.startsWith('rules/')).flatMap(([, text]) => [...text.matchAll(/^(?!order:).*\{function: (\w+)/gm)].map((m) => m[1]!));
    expect(sites.map((s) => s.function).sort()).toEqual(inFiles.sort());
    expect(sites.length).toBe(12);
    const conditions = { segment: (n: string) => named('classes', n).conditions, policy: (n: string) => named('policies', n).conditions, campaign: (n: string) => named('campaigns', n).conditions.map((c) => c.text) };
    for (const { kind, name, text } of sites) expect(conditions[kind](name), name).toContain(text);
    expect(named('functions', 'connected_calls')).toMatchObject({
      initial: { days: 30 }, // 用得最多的
      calls: [
        { name: 'WealthContactPolicy', params: { days: 30 }, text: '近 30 天内接通的电话触达少于 2 次' }, { name: 'DepositContactPolicy', text: '近 30 天内接通的电话触达少于 3 次' },
        { name: 'CardContactPolicy' },
      ],
    });
    expect(named('functions', 'phone_contacts').calls).toMatchObject([{ kind: 'campaign', name: 'WealthCheckup', params: { days: 90 } }]);
  });

  test('正反两个方向的关系，用在同样的地方；换算之前的属性，也算用到了', () => {
    expect(named('relations', 'hasContact').usage).toEqual(named('relations', 'contactOf').usage);
    expect(named('relations', 'hasContact').usage.actions).toEqual(['log_contact']);
    expect(named('properties', 'birthDate').usage.campaigns).toEqual(named('properties', 'age').usage.campaigns);
  });
});

describe('不属于某客群、指定了另一个活动的', () => {
  const answered = '{exists: {link: hasAnswer, where: {all: [{path: answerAbout, op: "=", value: PensionWeek}]}}}';
  /** 在最前面加一条。 */
  const adding = (file: string, line: string) => ({ [file]: files[file]!.replace(/^ {4}- /m, (dash) => `${dash}${line}\n${dash}`) });
  const { view: seen } = defined({
    ...files, ...adding('rules/segments/affluent.yaml', '{is_not_a: PayrollCustomer}'), ...adding('rules/segments/payroll.yaml', answered), ...adding('rules/policies/card_campaign.yaml', answered),
    ...adding('rules/campaigns/wealth_checkup.yaml', answered.replace(/}$/, ', quote: "-"}')), ...adding('rules/campaigns/pension_week.yaml', answered.replace(/}$/, ', quote: "-"}')),
    'functions/pension_answers.yaml': 'function: pension_answers\nlabel: 体验周答复过几次\ndescription: 一次\non: Customer\ncompute:\n  count: {link: hasAnswer, where: {all: [{path: answerAbout, op: "=", value: PensionWeek}]}}\n',
  });
  const termIn = <T extends { name: string }>(terms: T[], name: string) => terms.find((t) => t.name === name)!;

  test('用在哪里都算上，隔着客群的也算。正在判断的那个活动不算', () => {
    expect(termIn(seen.classes, 'PayrollCustomer').usage.segments).toEqual(['AffluentCustomer']);
    // 财富客户不属于代发客户，代发客户要答复过体验周：用到这两个客群的活动，都隔着它们用到了体验周
    const throughSegments = termIn(seen.classes, 'PayrollCustomer').usage.campaigns;
    expect(throughSegments).toEqual(expect.arrayContaining(['AffluentWealthInvite', 'PlatinumUpgrade']));
    expect(termIn(seen.campaigns, 'PensionWeek').usage).toEqual({
      functions: ['pension_answers'], segments: ['PayrollCustomer', 'AffluentCustomer'], policies: ['CardContactPolicy'], campaigns: expect.arrayContaining(['PensionWeek', 'WealthCheckup', ...throughSegments]), actions: [],
    });
    expect(termIn(seen.campaigns, 'PensionWeek').usage.campaigns).toHaveLength(throughSegments.length + 2);
    expect(termIn(seen.campaigns, 'LargeCertificate').usage).toEqual({ functions: [], segments: [], policies: [], campaigns: [], actions: [] });
  });

  test('影响图：不属于的客群连过去，指定的活动不连', () => {
    expect(seen.flow.filter((f) => f.from === 'PayrollCustomer').map((f) => f.to)).toContain('AffluentCustomer');
    expect(seen.flow.filter((f) => f.from === 'PensionWeek')).toEqual([]);
  });

  test('回读说得出是哪一个，正好是正在判断的那个也说名字', () => {
    expect(termIn(seen.classes, 'AffluentCustomer').conditions[0]).toBe('不属于代发工资客户（有对养老理财体验周的最近答复，且近 60 天内有代发工资入账）');
    expect(termIn(seen.campaigns, 'PensionWeek').conditions.filter((c) => c.text.includes('活动')).map((c) => c.text)).toEqual(['近 90 天内没有对这个活动的采纳或婉拒']);
    expect(termIn(seen.campaigns, 'PensionWeek').conditions[0]!.text).toBe('有对养老理财体验周的最近答复');
    expect(termIn(seen.policies, 'CardContactPolicy').conditions[0]).toBe('没有对养老理财体验周的最近答复');
  });
});

describe('分布怎么分组', () => {
  const bins = (...edges: [from: number, count: number][]): Bin[] => edges.map(([from, count], i) => ({ from, to: edges[i + 1]?.[0] ?? null, count }));

  test('等宽分组不超过十组，门槛正好落在边上', () => {
    const ages = Array.from({ length: 70 }, (_, i): [number, number] => [18 + i, 1]);
    expect(evenBins(ages).map((b) => [b.from, b.to, b.count])).toEqual([[10, 20, 2], [20, 30, 10], [30, 40, 10], [40, 50, 10], [50, 60, 10], [60, 70, 10], [70, 80, 10], [80, 90, 8]]);
    expect(evenBins(ages, [55]).map((b) => b.from)).toEqual([10, 20, 30, 40, 50, 55, 60, 70, 80]);
    expect(evenBins([[-100, 1], [720, 2]]).map((b) => [b.from, b.count])).toEqual([[-100, 1], [0, 0], [100, 0], [200, 0], [300, 0], [400, 0], [500, 0], [600, 0], [700, 2]]);
    expect(evenBins([[3, 7]])).toEqual([{ from: 3, to: 4, count: 7 }]);
    expect(evenBins([])).toEqual([]);
  });

  test.each<[Pick<Bin, 'from' | 'to'>, string | null, boolean, string]>([
    [{ from: 2, to: 3 }, '次', true, '2 次'],
    [{ from: 5, to: 10 }, '次', true, '5 至 9 次'],
    [{ from: 100, to: null }, '笔', true, '100 笔以上'],
    [{ from: -100, to: 0 }, '天', true, '已过 1 至 100 天'],
    [{ from: 0, to: 0.0001 }, '元', false, '0 元'],
    [{ from: 0.0001, to: 1_000 }, '元', false, '不到 1,000 元'],
    [{ from: 5_000, to: 5_000.0001 }, '元', false, '5,000 元'], // 门槛是“高于 5,000”，正好 5,000 的单独一组
    [{ from: 5_000.0001, to: 10_000 }, '元', false, '5,000 至 1 万元'],
    [{ from: 100_000, to: 100_040 }, '元', false, '10 万至 100,040 元'], // 说成“10 万至 10 万”就看不懂了
    [{ from: 123_400, to: 500_000 }, '元', false, '12.34 万至 50 万元'],
    [{ from: 5_000, to: 10_000 }, '元', false, '5,000 至 1 万元'],
    [{ from: 10_000_000, to: null }, '元', false, '1,000 万元以上'],
  ])('%o 写成 %s %s → %s', (bin, unit, isWhole, label) => {
    expect(labelOf({ ...bin, count: 0 }, unit, isWhole)).toBe(label);
  });

  test('基准日往回拨过，还没有发生的记录说成几天后，不说已过', () => {
    expect([labelOf({ from: -20, to: 0, count: 0 }, '天', true, 'daysSince'), labelOf({ from: -1, to: 0, count: 0 }, '个月', true, 'monthsSince')]).toEqual(['1 至 20 天后', '1 个月后']);
    expect([spaced(`到期日在${awayFrom('daysUntil', 0)}`), spaced(`到期日在${awayFrom('daysUntil', 10)}`)]).toEqual(['到期日在今天', '到期日在 10 天后']);
    expect([awayFrom('daysSince', -22), awayFrom('daysSince', 0), awayFrom('daysSince', 5), awayFrom('monthsSince', -1), awayFrom('monthsSince', 1), awayFrom('daysUntil', -3)])
      .toEqual(['22 天后', '今天', '5 天前', '1 个月后', '上月', '3 天前']);
  });

  test('门槛的线画在数的人那一边。同一条线写在一起，全在一边的不画', () => {
    const spread = bins([0, 60], [1, 30], [2, 8], [3, 2]);
    const blocked = (who: string, from: number) => ({ who, say: (names: string) => `${names}不推`, counted: (v: number) => v >= from });
    expect(cutsOf(spread, [blocked('存款类', 3), blocked('理财类', 2), blocked('信用卡类', 2), blocked('谁也不挡', 9)])).toEqual([
      { before: 2, side: 'below', count: 10, text: '理财类、信用卡类不推' }, { before: 3, side: 'below', count: 2, text: '存款类不推' },
    ]);
    const checkup = (counted: (v: number) => boolean) => cutsOf(spread, [{ who: '财富体检', say: (names) => names, counted }]);
    expect(checkup((v) => v === 0)).toEqual([{ before: 1, side: 'above', count: 60, text: '财富体检' }]);
    // 夹在中间的，两头各一条，数的都是中间的人；中间挖掉一块的，一边一条，各数各的
    expect(checkup((v) => v === 1 || v === 2)).toEqual([{ before: 1, side: 'below', count: 38, text: '财富体检' }, { before: 3, side: 'above', count: 38, text: '财富体检' }]);
    expect(checkup((v) => v !== 1)).toEqual([{ before: 1, side: 'above', count: 60, text: '财富体检' }, { before: 2, side: 'below', count: 10, text: '财富体检' }]);
  });
});

test('以前的发布没有函数和动作，汇总直接写在口径里，也看得了', () => {
  const { campaigns, segments, policies } = parseRules(Object.fromEntries(Object.entries(files).map(([file, text]) => [file, text.replace(/^order: .*\n/m, '')]))); // 也没有名单的排法
  const older = {
    ...Object.fromEntries(Object.entries(files).filter(([file]) => file.startsWith('ontology/'))),
    ...Object.fromEntries([...campaigns, ...segments, ...policies].map((f) => [f.file, stringify(f.rule)])),
  };
  const { view: seen } = definitionsOf(older, semantics, generate(compileRules(parseRules(older), semantics), enumValues, '2026-12-28').campaigns);
  expect([seen.functions, seen.actions, seen.campaigns.length]).toEqual([[], [], 20]);
  for (const c of seen.classes) expect(c.usage, c.name).toEqual({ ...named('classes', c.name).usage, functions: [], actions: [] });
});
