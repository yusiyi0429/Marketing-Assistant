// 发布页：两份文件差在哪几处，每一处说成什么。不起进程，条件的中文用本体的快照编译出来。
import { describe, expect, test } from 'vitest';
import type { CountChange, SegmentChange } from '../../src/api.ts';
import { binsOf, countedFrom, type Counted } from '../../src/platform/moves.ts';
import { changesOf, readingOf } from '../../src/platform/releases.ts';
import type { Semantics } from '../../src/semantic/semantics.ts';
import { readSemantics, readTree } from '../fixtures.ts';

const semantics = readSemantics();
const files = readTree('ontology', 'functions', 'rules', 'actions');
const reading = (written: typeof files, known = semantics) => readingOf(written, known, '2026-12-28');
const original = reading(files);

function edited(...edits: [file: string, from: string, to: string][]): typeof files {
  const written = { ...files };
  for (const [file, from, to] of edits) {
    expect(written[file]!.split(from).length, `${file} 里应当恰好有一处 ${from}`).toBe(2);
    written[file] = written[file]!.replace(from, () => to);
  }
  return written;
}
/** 只改了本体的，快照对不上改过的本体，条件不用重新编译。 */
const changes = (after: typeof files, compiles = true) => changesOf(files, after, { before: original, after: compiles ? reading(after) : null });
const said = (after: typeof files, compiles = true) => changes(after, compiles).map((c) => [c.kind, c.id, c.title, ...c.says]);

const [BANK, CAMPAIGNS, MAPPING, SHAPES] = ['ontology/bank.ttl', 'ontology/campaigns.ttl', 'ontology/mapping.ttl', 'ontology/shapes.ttl'];

test('一样的文件没有改动', () => {
  expect(changes({ ...files })).toEqual([]);
});

describe('本体', () => {
  test('中文名、同义词、说明、单位、上级，各说从什么改成什么', () => {
    expect(said(edited(
      [BANK, 'rdfs:label "信用卡"@zh ;   skos:altLabel "贷记卡"@zh', 'rdfs:label "贷记卡"@zh ;   skos:altLabel "信用卡"@zh , "卡片"@zh'],
      [BANK, '平均不低于 50 万元。', '平均不低于 60 万元。'],
      [BANK, 'rdfs:label "触达记录"@zh ; skos:altLabel "营销触达"@zh ; :unit "次"@zh', 'rdfs:label "触达记录"@zh ; :unit "通"@zh'],
      [BANK, ':LumpSumDeposit     a owl:Class ; rdfs:subClassOf :TimeDeposit', ':LumpSumDeposit     a owl:Class ; rdfs:subClassOf :Product'],
    ), false)).toEqual([
      ['changed', `${BANK}#Contact`, '触达记录', '去掉了同义词“营销触达”', '单位从“次”改成“通”'],
      ['changed', `${BANK}#LumpSumDeposit`, '整存整取', '上级从“定期存款”改成“产品”'],
      ['changed', `${BANK}#CreditCard`, '贷记卡', '中文名从“信用卡”改成“贷记卡”', '去掉了同义词“贷记卡”', '加了同义词“信用卡”', '加了同义词“卡片”'],
      ['changed', `${BANK}#AffluentCustomer`, '财富客户', '说明从“近 3 个整月的月日均资产，平均不低于 50 万元。”改成“近 3 个整月的月日均资产，平均不低于 60 万元。”'],
    ]);
  });

  test('活动的事实用本体里的叫法，数字不加引号', () => {
    expect(said(edited([CAMPAIGNS, ':priority 88 ;\n    :sells "固收增强一年"@zh ;\n    :quota 600 ;', ':priority 88 ;\n    :sells "固收增强一年"@zh , "稳健理财 90 天"@zh ;\n    :quota 800 ;']), false)).toEqual([
      ['changed', `${CAMPAIGNS}#AffluentWealthInvite`, '财富客户专属理财', '加了活动产品“稳健理财 90 天”', '活动名额从 600 改成 800'],
    ]);
  });

  test('新加的把写了的都说一遍，去掉的说去掉了；原文和前后都带着', () => {
    const line = ':PlatinumCard       a owl:Class ; rdfs:subClassOf :CreditCard ; rdfs:label "白金卡"@zh ; skos:altLabel "白金"@zh , "白金信用卡"@zh .';
    const added = edited([BANK, '# ---------- 类：活动和策略 ----------', `${line}\n\n# ---------- 类：活动和策略 ----------`]);
    expect(changes(added, false)).toEqual([{
      id: `${BANK}#PlatinumCard`, file: BANK, title: '白金卡', kind: 'added', before: null, after: line,
      says: ['种类“类”', '上级“信用卡”', '中文名“白金卡”', '同义词“白金”、“白金信用卡”'],
      subject: 'PlatinumCard', sort: '新类', note: '上级是“信用卡”', moves: null, gate: null,
    }]);
    expect(changesOf(added, files, { before: null, after: null })).toEqual([
      { id: `${BANK}#PlatinumCard`, file: BANK, title: '白金卡', kind: 'removed', before: line, after: null, says: ['整条去掉了'], subject: 'PlatinumCard', sort: '去掉类', note: null, moves: null, gate: null },
    ]);
  });

  test('绑定和约束说改了第几行，行号是新文件里的', () => {
    const lineOf = (file: string, text: string) => files[file]!.split('\n').findIndex((l) => l.includes(text)) + 1;
    expect(said(edited([MAPPING, 'rr:column "birth_date"', 'rr:column "born_on"'], [SHAPES, 'sh:path :riskLevel ;       sh:minInclusive 1 ; sh:maxInclusive 5', 'sh:path :riskLevel ;       sh:minInclusive 1 ; sh:maxInclusive 6']), false)).toEqual([
      ['changed', `${MAPPING}#CustomerMap`, '客户的绑定', `改了第 ${lineOf(MAPPING, 'birth_date')} 行`],
      ['changed', `${SHAPES}#CustomerShape`, '客户的约束', `改了第 ${lineOf(SHAPES, ':riskLevel')} 行`],
    ]);
    expect(said(edited([SHAPES, '    sh:property [ sh:path :openDate ;        sh:minCount 1 ] ;\n', '']), false)).toEqual([
      ['changed', `${SHAPES}#CustomerShape`, '客户的约束', `去掉了原来的第 ${lineOf(SHAPES, ':openDate')} 行`],
    ]);
  });

  test('只改了注释或者排版的也算一处，写明没有别的', () => {
    const only = '只改了注释或者排版';
    // 定义里面的空格、定义外面的注释、空行、两条定义换了先后
    expect(said(edited([BANK, ':Customer     a owl:Class ;', ':Customer a owl:Class ;']), false)).toEqual([['changed', `${BANK}#Customer`, '客户', only]]);
    const comment = edited([MAPPING, '# 除了造数时的几位黄金客户，这张表只由动作写，见 actions/log_feedback.yaml', '# 这张表只由动作写']);
    expect(changes(comment, false)).toEqual([{
      id: `${MAPPING}#注释`, file: MAPPING, title: '注释', kind: 'changed', says: [only],
      before: '# 除了造数时的几位黄金客户，这张表只由动作写，见 actions/log_feedback.yaml', after: '# 这张表只由动作写',
      subject: '注释', sort: '改注释', note: null, moves: null, gate: null,
    }]);
    expect(said(edited([BANK, '\n\n# ---------- 注解 ----------', '\n\n\n# ---------- 注解 ----------']), false)).toEqual([['changed', `${BANK}#注释`, '注释', only]]);
    const [sms, appChannel] = [':SmsChannel ', ':AppChannel '].map((name) => files[BANK]!.split('\n').find((l) => l.startsWith(name))!);
    expect(said(edited([BANK, `${sms}\n${appChannel}\n`, `${appChannel}\n${sms}\n`]), false)).toEqual([['changed', `${BANK}#注释`, '注释', only]]);
  });
});

describe('口径、函数、动作', () => {
  test('条件用中文回读，版本、生效期、原句各说各的', () => {
    expect(said(edited(
      ['rules/segments/affluent.yaml', 'value: 500000', 'value: 600000'], ['rules/segments/affluent.yaml', 'version: 1', 'version: 2'],
      ['rules/policies/wealth_campaign.yaml', 'op: ">=", value: 2}', 'op: ">=", value: 3}'],
      ['rules/campaigns/pension_week.yaml', 'to: 2027-01-31', 'to: 2027-01-20'],
    ))).toEqual([
      ['changed', 'rules/campaigns/pension_week.yaml#PensionWeek', '养老理财体验周的口径', '生效期从“2026-12-01 至 2027-01-31”改成“2026-12-01 至 2027-01-20”'],
      ['changed', 'rules/policies/wealth_campaign.yaml#WealthContactPolicy', '理财类频控的口径', '条件从“近 30 天内接通的电话触达少于 2 次”改成“近 30 天内接通的电话触达少于 3 次”'],
      ['changed', 'rules/segments/affluent.yaml#AffluentCustomer', '财富客户的口径', '版本从 1 改成 2',
        '条件从“近 3 个整月的月日均资产平均不低于 500,000 元”改成“近 3 个整月的月日均资产平均不低于 600,000 元”'],
    ]);
  });

  test('多了一条、少了一条条件，说得出是哪一条；只换了原句的，说原句', () => {
    const file = 'rules/policies/card_suitability.yaml';
    expect(said(edited([file, '    - {path: age, op: ">", value: 60}\n', '    - {path: riskLevel, op: "<", value: 2}\n    - {path: marketingOptOut, op: "=", value: true}\n']))[0]!.slice(3)).toEqual([
      '去掉了条件“年龄不高于 60 周岁”', '加了条件“风险等级不低于 2 级”', '加了条件“未谢绝营销”',
    ]);
    const quote = '最近 3 个完整自然月的月日均资产，平均不低于 50 万元';
    expect(said(edited(['rules/campaigns/platinum_upgrade.yaml', quote, '平均不低于 50 万元']))[0]!.slice(3)).toEqual([`原句从“${quote}”改成“平均不低于 50 万元”`]);
  });

  test('函数说参数的范围和算法，动作说不出来的给行号', () => {
    expect(said(edited(
      ['functions/connected_calls.yaml', 'max: 365', 'max: 90'], ['functions/average_assets.yaml', 'avg:', 'max:'],
      ['actions/log_feedback.yaml', 'label: 记反馈', 'label: 记答复'], ['actions/log_feedback.yaml', '  note: {type: note, optional: true}', '  note: {type: note}'],
    ), false).map(([, id, title, ...says]) => [id, title, ...says])).toEqual([
      ['functions/average_assets.yaml#average_assets', '近 {months} 个整月平均资产', '改了第 8 行'],
      ['functions/connected_calls.yaml#connected_calls', '近 {days} 天接通的电话', '参数 days 从“天数，1 至 365”改成“天数，1 至 90”'],
      ['actions/log_feedback.yaml#log_feedback', '记答复', '中文名从“记反馈”改成“记答复”', '改了第 2、11 行'],
    ]);
    const how = said(edited(['functions/average_assets.yaml', 'avg:', 'max:']))[0]!.at(-1)!;
    expect(how).toBe('算法从“月资产记录里，距今整月数在 1 至 6 个月之间，月日均资产平均”改成“月资产记录里，距今整月数在 1 至 6 个月之间，月日均资产最大”');
  });

  test('YAML 里只改了注释的，写明没有别的；整个文件新加、去掉的也算一处', () => {
    expect(said(edited(['rules/policies/wealth_campaign.yaml', '   # 频控', '   # 打扰次数']))[0]!.slice(3)).toEqual(['只改了注释或者排版']);
    const { 'rules/segments/payroll.yaml': _, ...without } = files;
    expect(said(without, false)).toEqual([['removed', 'rules/segments/payroll.yaml#PayrollCustomer', '代发工资客户的口径', '整条去掉了']]);
    expect(changesOf(without, files, { before: null, after: original })).toMatchObject([
      { kind: 'added', id: 'rules/segments/payroll.yaml#PayrollCustomer', says: expect.arrayContaining(['版本 1', '条件“近 60 天内有代发工资入账”']) },
    ]);
  });

  test('改到一半、写法不对的，不报错，说改了第几行', () => {
    expect(said(edited(['rules/segments/affluent.yaml', 'subject: Customer', 'subject: [Customer']), false)[0]!.slice(3)).toEqual(['改了第 3 行']);
  });
});

// ---------- 动到谁 ----------

const [AFFLUENT, PAYROLL] = ['rules/segments/affluent.yaml', 'rules/segments/payroll.yaml'];
/** 提交时算的：写了的变了几位，没有写的没有变。 */
function counted(moved: Record<string, { added?: number; removed?: number }>, extra: SegmentChange[] = [], people: Counted['people'] = {}): Counted {
  const { compiled, view } = original;
  const change = (name: string) => ({ added: 0, removed: 0, ...moved[name] });
  const total = (name: string) => ({ before: 100, after: 100 + change(name).added - change(name).removed });
  return {
    campaigns: view.campaigns.map(({ name, label }): CountChange => ({ campaign: name, label, ...total(name), ...change(name), added_examples: [], removed_examples: [] })),
    segments: [...compiled.segments.map(({ segment: { name, label } }) => ({ segment: name, label, ...total(name), ...change(name) })), ...extra], people,
  };
}
/** 每一处：编号里 # 后面的名字，动到谁。known 是改完的本体，没有改的用快照。 */
const movesIn = (after: typeof files, counts: Counted | null, known = semantics) =>
  Object.fromEntries(changesOf(files, after, { before: original, after: reading(after, known) }, counts).map((c) => [c.id.replace(/^(\w+)\/(.*\/)?/, ''), c.moves]));
/** 快照改一处，像是本体改了以后读出来的。 */
function known(change: (vocabulary: Semantics['vocabulary']) => void): Semantics {
  const after = structuredClone(semantics);
  change(after.vocabulary);
  return after;
}
const GATE: [string, string, string] = [AFFLUENT, 'value: 500000', 'value: 600000'];
const FREQUENCY: [string, string, string] = ['rules/policies/wealth_campaign.yaml', 'op: ">=", value: 2}', 'op: ">=", value: 3}'];
const COMMENT: [string, string, string] = [BANK, '平均不低于 50 万元。', '平均不低于 60 万元。'];

describe('动到谁', () => {
  test('照用途认领：说明不算，门槛认客群和用到它的活动，频控认它管着的', () => {
    const counts = counted({ AffluentCustomer: { removed: 9 }, PlatinumUpgrade: { removed: 2 }, AffluentWealthInvite: { removed: 3, added: 1 }, PensionWeek: { added: 1 } });
    expect(movesIn(edited(GATE, COMMENT, FREQUENCY), counts)).toEqual({
      'bank.ttl#AffluentCustomer': [], 'affluent.yaml#AffluentCustomer': ['AffluentCustomer', 'AffluentWealthInvite', 'PlatinumUpgrade'],
      'wealth_campaign.yaml#WealthContactPolicy': ['PensionWeek', 'AffluentWealthInvite'], // 两处都碰着专属理财，两处都写
    });
  });

  test('进出一样多，人数没有变，也是动到人', () => {
    expect(movesIn(edited(GATE), counted({ PlatinumUpgrade: { added: 2, removed: 2 } }))).toEqual({ 'affluent.yaml#AffluentCustomer': ['PlatinumUpgrade'] });
  });

  test('一个人都没有动到的，都是空的；没有算过的说不出来', () => {
    expect(movesIn(edited(GATE, FREQUENCY), counted({}))).toEqual({ 'affluent.yaml#AffluentCustomer': [], 'wealth_campaign.yaml#WealthContactPolicy': [] });
    expect(movesIn(edited(GATE, COMMENT), null)).toEqual({ 'bank.ttl#AffluentCustomer': null, 'affluent.yaml#AffluentCustomer': null });
  });

  test('函数顺着引用它的客群和策略找；只改标签和说明的不算', () => {
    const counts = counted({ AffluentCustomer: { added: 1 }, PlatinumUpgrade: { added: 1 }, CardInstallment: { removed: 1 } });
    expect(movesIn(edited(['functions/average_assets.yaml', 'avg:', 'max:'], FREQUENCY, ['functions/connected_calls.yaml', 'label: 近 {days} 天接通的电话', 'label: 近 {days} 天打通的电话']), counts)).toEqual({
      'average_assets.yaml#average_assets': ['AffluentCustomer', 'CardInstallment', 'PlatinumUpgrade'], 'connected_calls.yaml#connected_calls': [], 'wealth_campaign.yaml#WealthContactPolicy': ['CardInstallment'], // 分期没有谁认领，能动到人的两处都写
    });
  });

  test('映射、认不出来的、读不懂的，当成什么都能影响；约束和动作不算', () => {
    const counts = counted({ PensionWeek: { added: 1 }, PayrollCustomer: { added: 1 } });
    const all = ['PayrollCustomer', 'PensionWeek'];
    expect(movesIn(edited([MAPPING, 'rr:column "birth_date"', 'rr:column "born_on"'], [SHAPES, 'sh:path :riskLevel ;       sh:minInclusive 1 ; sh:maxInclusive 5', 'sh:path :riskLevel ;       sh:minInclusive 1 ; sh:maxInclusive 6'],
      ['actions/log_feedback.yaml', '  note: {type: note, optional: true}', '  note: {type: note}'], [BANK, '# ---------- 类：活动和策略 ----------', ':Odd owl:sameAs :Customer .\n\n# ---------- 类：活动和策略 ----------']), counts)).toEqual({
      'bank.ttl#Odd': all, 'mapping.ttl#CustomerMap': all, 'shapes.ttl#CustomerShape': [], 'log_feedback.yaml#log_feedback': [],
    });
    const broken = edited([PAYROLL, 'subject: Customer', 'subject: [Customer']);
    expect(changesOf(files, broken, { before: original, after: null }, counts).map((c) => c.moves)).toEqual([all]);
  });

  test('人数变了，改的却都不该动到人，就是看漏了，全部写上', () => {
    expect(movesIn(edited(COMMENT, [SHAPES, 'sh:path :riskLevel ;       sh:minInclusive 1 ; sh:maxInclusive 5', 'sh:path :riskLevel ;       sh:minInclusive 1 ; sh:maxInclusive 6']), counted({ PensionWeek: { added: 1 } }))).toEqual({
      'bank.ttl#AffluentCustomer': ['PensionWeek'], 'shapes.ttl#CustomerShape': ['PensionWeek'],
    });
  });

  test('类换了上级，原来的和后来的用途都算；归进了旁边的类，用那个类的也算', () => {
    const moveUnder: [string, string, string] = [BANK, ':LumpSumDeposit     a owl:Class ; rdfs:subClassOf :TimeDeposit', ':LumpSumDeposit     a owl:Class ; rdfs:subClassOf :CreditCard'];
    const after = known(({ classes }) => {
      classes.get('LumpSumDeposit')!.ancestors = ['LumpSumDeposit', 'CreditCard', 'Product'];
      classes.get('TimeDeposit')!.descendants = classes.get('TimeDeposit')!.descendants.filter((name) => name !== 'LumpSumDeposit');
      classes.get('CreditCard')!.descendants.push('LumpSumDeposit');
    });
    const counts = counted({ NearMaturityTimeDepositCustomer: { removed: 1 }, NewCustomerDeposit: { added: 1 }, FirstCardOffer: { removed: 1 }, DormantWakeup: { added: 1 } });
    expect(movesIn(edited(moveUnder, ['rules/campaigns/dormant_wakeup.yaml', 'to: 2027-04-30', 'to: 2027-03-31']), counts, after)).toEqual({
      'bank.ttl#LumpSumDeposit': ['NearMaturityTimeDepositCustomer', 'NewCustomerDeposit', 'FirstCardOffer'], 'dormant_wakeup.yaml#DormantWakeup': ['DormantWakeup'],
    });
    // 代发客户写成财富客户的下级，财富客户就多了人
    const nested = known(({ classes }) => { classes.get('PayrollCustomer')!.ancestors = ['PayrollCustomer', 'AffluentCustomer', 'Customer']; });
    expect(movesIn(edited([BANK, ':PayrollCustomer a owl:Class ; rdfs:subClassOf :Customer ;', ':PayrollCustomer a owl:Class ; rdfs:subClassOf :AffluentCustomer ;'], FREQUENCY), counted({ AffluentCustomer: { added: 5 }, PlatinumUpgrade: { added: 2 } }), nested)).toEqual({
      'bank.ttl#PayrollCustomer': ['AffluentCustomer', 'PlatinumUpgrade'], 'wealth_campaign.yaml#WealthContactPolicy': [],
    });
  });

  describe('新加的', () => {
    const SEGMENT = 'rules/segments/no_time_deposit.yaml';
    const declared = ':NoTimeDepositCustomer a owl:Class ; rdfs:subClassOf :Customer ; rdfs:label "未持有定期存款的客户"@zh ;\n    :definedIn "rules/segments/no_time_deposit.yaml" .';
    const inverse = ':hasManaged a owl:ObjectProperty ; owl:inverseOf :managedBy ; rdfs:domain :Manager ; rdfs:range :Customer ; rdfs:label "管着的客户"@zh .';
    const derived = ':daysSinceFeedback a owl:DatatypeProperty ; rdfs:domain :Feedback ; rdfs:range xsd:integer ; rdfs:label "距反馈天数"@zh ; :derivedFrom :feedbackDate ; :derivation "daysSince" .';
    const heading = '# ---------- 类：活动和策略 ----------';
    const withNew = (source: typeof files) => ({
      ...source, [BANK]: source[BANK]!.replace(heading, () => `${declared}\n${inverse}\n${derived}\n\n${heading}`),
      [SEGMENT]: 'segment: NoTimeDepositCustomer\nversion: 1\nsubject: Customer\nwhen:\n  all:\n    - not_exists:\n        link: holds\n        where:\n          all:\n            - {path: ofProduct, is_a: TimeDeposit}\n',
    });
    const after = known(({ classes, properties }) => {
      classes.set('NoTimeDepositCustomer', { ...classes.get('PayrollCustomer')!, name: 'NoTimeDepositCustomer', label: '未持有定期存款的客户', ancestors: ['NoTimeDepositCustomer', 'Customer'], descendants: ['NoTimeDepositCustomer'], definedIn: SEGMENT });
      properties.set('hasManaged', { ...properties.get('managedBy')!, name: 'hasManaged', label: '管着的客户', domain: 'Manager', range: 'Customer', inverseOf: 'managedBy' });
      properties.set('daysSinceFeedback', { ...properties.get('daysSinceContact')!, name: 'daysSinceFeedback', label: '距反馈天数', domain: 'Feedback', derived: { from: 'feedbackDate', by: 'daysSince' } });
    });
    const extra = [{ segment: 'NoTimeDepositCustomer', label: '未持有定期存款的客户', before: null, after: 57_308, added: 57_308, removed: 0 }];

    test('没有活动用的客群、反方向的关系、换算，和挪门槛放在一起，都不动到人', () => {
      const found = changesOf(files, withNew(edited(GATE)), { before: original, after: reading(withNew(edited(GATE)), after) }, counted({ AffluentCustomer: { removed: 9 }, PlatinumUpgrade: { removed: 2 } }, extra));
      expect(found.map((c) => [c.subject, c.sort, c.note, c.moves])).toEqual([
        ['NoTimeDepositCustomer', '新客群', '圈到 57,308 人，还没有活动用', []], ['hasManaged', '新关系', '反方向是“所属客户经理”', []], ['daysSinceFeedback', '新换算', '由反馈日期换算', []],
        ['AffluentCustomer', '改门槛', null, ['AffluentCustomer', 'PlatinumUpgrade']], ['NoTimeDepositCustomer', '新客群', '圈到 57,308 人，还没有活动用', []],
      ]);
    });

    test('有活动用上了，那个活动的人数变了，声明、口径和活动三处都写', () => {
      const file = 'rules/campaigns/pension_week.yaml';
      const used = withNew(edited([file, 'when:\n  all:\n', 'when:\n  all:\n    - {is_a: NoTimeDepositCustomer, quote: 没有定期}\n']));
      const found = changesOf(files, used, { before: original, after: reading(used, after) }, counted({ PensionWeek: { removed: 2 } }, extra));
      expect(found.map((c) => [c.subject, c.sort, c.note, c.moves])).toEqual([
        ['NoTimeDepositCustomer', '新客群', '圈到 57,308 人，1 个活动用', ['PensionWeek']], ['hasManaged', '新关系', '反方向是“所属客户经理”', []], ['daysSinceFeedback', '新换算', '由反馈日期换算', []],
        ['PensionWeek', expect.any(String), null, ['PensionWeek']], ['NoTimeDepositCustomer', '新客群', '圈到 57,308 人，1 个活动用', ['PensionWeek']],
      ]);
    });

    test('关系的一头写错了类，归错了记录，用那个类的都算', () => {
      const wrong = withNew(files);
      const typed = known(({ classes, properties }) => {
        classes.set('NoTimeDepositCustomer', after.vocabulary.classes.get('NoTimeDepositCustomer')!);
        properties.set('daysSinceFeedback', after.vocabulary.properties.get('daysSinceFeedback')!);
        properties.set('hasManaged', { ...after.vocabulary.properties.get('hasManaged')!, range: 'Holding' });
      });
      const counts = counted({ PlatinumUpgrade: { added: 1 } }, extra);
      expect(movesIn({ ...wrong, [BANK]: wrong[BANK]!.replace('rdfs:domain :Manager ; rdfs:range :Customer', 'rdfs:domain :Manager ; rdfs:range :Holding') }, counts, typed)).toMatchObject({ 'bank.ttl#hasManaged': ['PlatinumUpgrade'], 'bank.ttl#daysSinceFeedback': [] });
    });
  });

  test('以前存的是一个数组，只有活动的人数，当作没有算过客群', () => {
    const { campaigns } = counted({});
    expect([countedFrom(campaigns), countedFrom(null)]).toEqual([{ campaigns, counted: null }, { campaigns: null, counted: null }]);
    expect(countedFrom(counted({}))).toEqual({ campaigns, counted: counted({}) });
  });
});

describe('说成几个字', () => {
  const sorts = (...edits: [string, string, string][]) => changes(edited(...edits)).map((c) => c.sort);
  test('只改一项的说是哪一项，改了几项的说改的是什么', () => {
    expect(sorts(COMMENT)).toEqual(['改说明']);
    expect(sorts(COMMENT, [BANK, 'rdfs:label "财富客户"@zh', 'rdfs:label "富裕客户"@zh'])).toEqual(['改客群']);
    expect(sorts(FREQUENCY, ['rules/policies/wealth_campaign.yaml', '   # 频控', '   # 打扰次数'])).toEqual(['改条件']);
    expect(sorts(['functions/connected_calls.yaml', 'max: 365', 'max: 90'], ['rules/policies/card_campaign.yaml', 'policy:', '# 说明\npolicy:'])).toEqual(['改参数', '改注释']);
    expect(sorts([MAPPING, 'rr:column "birth_date"', 'rr:column "born_on"'])).toEqual(['改绑定']);
  });
});

describe('挪门槛', () => {
  const moved = (after: typeof files, counts: Counted | null = null) => changes(after).length > 0 && changesOf(files, after, { before: original, after: reading(after) }, counts).find((c) => c.file === AFFLUENT)!;

  test('说从多少到多少，哪几份文档还写着原来的；没有算过人数的，走的人是空的', () => {
    const quotes = [{ campaign: 'AffluentWealthInvite', label: '财富客户专属理财', text: '平均达到 50 万元及以上' }, { campaign: 'PlatinumUpgrade', label: '白金卡升级', text: '平均不低于 50 万元' }];
    const gate = { phrase: '近 3 个整月的月日均资产平均不低于', scale: 10_000, unit: '万元', before: 500_000, after: 600_000, people: null, quotes };
    expect(moved(edited(GATE, [AFFLUENT, 'version: 1', 'version: 2']))).toMatchObject({ sort: '改门槛', gate });
    // 一起改了的文档就不提了
    expect(moved(edited(GATE, ['rules/campaigns/platinum_upgrade.yaml', '平均不低于 50 万元', '平均不低于 60 万元']))).toMatchObject({ gate: { ...gate, quotes: quotes.slice(0, 1) } });
    const people = { side: 'left' as const, count: 3, bins: [{ from: 500_000, to: 550_000, count: 2 }, { from: 550_000, to: 600_000, count: 1 }] };
    expect(moved(edited(GATE), counted({ AffluentCustomer: { removed: 3 } }, [], { AffluentCustomer: people }))).toMatchObject({ gate: { ...gate, people } });
  });

  test('还改了别的，就不是挪门槛', () => {
    expect(moved(edited(GATE, [AFFLUENT, 'months: 3', 'months: 6']))).toMatchObject({ sort: '改条件', gate: null });
    expect(moved(edited(GATE, [AFFLUENT, 'op: ">="', 'op: ">"']))).toMatchObject({ gate: null });
    expect(moved(edited([AFFLUENT, 'version: 1', 'version: 2']))).toMatchObject({ gate: null });
  });

  test('分档：两头到新旧门槛为止，正好在边上的照条件的写法算', () => {
    const counts = (op: '>=' | '>' | '<=' | '<') => binsOf(op, 50_000, [500_000, 620_000], [500_000, 549_999, 550_000, 550_000, 600_000, 620_000]).map((b) => [b.from, b.to, b.count]);
    expect(counts('>=')).toEqual([[500_000, 550_000, 2], [550_000, 600_000, 2], [600_000, 620_000, 1]]);
    expect(counts('<=')).toEqual([[500_000, 550_000, 3], [550_000, 600_000, 1], [600_000, 620_000, 1]]);
    expect([counts('>'), counts('<')]).toEqual([counts('<='), counts('>=')]);
    expect(binsOf('>=', 0.1, [0.3, 0.7], []).map((b) => b.from)).toEqual([0.3, 0.4, 0.5, 0.6]);
    const far = binsOf('>=', 1, [10, 1_000_000], [10, 999_999]);
    expect(far.length).toBeLessThanOrEqual(24);
    expect([far[0]!.from, far.at(-1)!.to, far.reduce((n, b) => n + b.count, 0)]).toEqual([10, 1_000_000, 2]);
  });
});

test('哪个文件、哪一行变了，都至少有一处改动，编号不重复', () => {
  for (const [file, text] of Object.entries(files)) {
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i += 7) {
      const found = changesOf(files, { ...files, [file]: lines.toSpliced(i, 1).join('\n') }, { before: null, after: null });
      expect(found.length, `${file}:${i + 1}`).toBeGreaterThan(0);
      expect(new Set(found.map((c) => c.id)).size).toBe(found.length);
      expect(found.every((c) => c.file === file && c.says.length > 0)).toBe(true);
    }
  }
});
