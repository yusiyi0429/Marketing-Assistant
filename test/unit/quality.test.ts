// 存发布时在编译之外多查的两样：活动文档照固定的样子写，下级客群的定义引用了上级。
import { describe, expect, test } from 'vitest';
import { docProblems } from '../../src/quality/docs.ts';
import { looseSegments } from '../../src/quality/segments.ts';
import { compileRules } from '../../src/rules/compile.ts';
import { parseRules } from '../../src/rules/load.ts';
import { readSemantics, readTree } from '../fixtures.ts';

const semantics = readSemantics();

describe('活动文档', () => {
  const docs = readTree('campaign_docs');
  const PENSION = 'campaign_docs/pension_week.md';
  /** 改过养老理财体验周那份文档以后报的问题。 */
  const after = (change: (text: string) => string): string[] => {
    const text = change(docs[PENSION]!);
    expect(text).not.toBe(docs[PENSION]);
    return docProblems(semantics.campaigns, { ...docs, [PENSION]: text }).map((p) => {
      expect(p.file).toBe(PENSION);
      return p.message;
    });
  };
  const FIVE = '一、活动时间 二、目标客群 三、活动权益 四、必须披露语 五、注意事项';

  test('仓库里的 20 份都过', () => expect(docProblems(semantics.campaigns, docs)).toEqual([]));

  test.each<[string, (text: string) => string, string[]]>([
    ['缺一节', (t) => t.replace('## 五、注意事项\n', ''), ['缺“五、注意事项”这一节']],
    ['标题改了字', (t) => t.replace('## 五、注意事项', '## 五、注意'), ['缺“五、注意事项”这一节', `多了一个“五、注意”，只能是这五个：${FIVE}`]],
    ['降成三级标题', (t) => t.replace('## 一、', '### 一、'), ['缺“一、活动时间”这一节']],
    ['多一节', (t) => `${t}\n## 六、附件\n\n无。\n`, [`多了一个“六、附件”，只能是这五个：${FIVE}`]],
    ['同一节写了两遍', (t) => `${t}\n## 五、注意事项\n\n无。\n`, [`多了一个“五、注意事项”，只能是这五个：${FIVE}`]],
    ['先后不对', (t) => t.replace('## 一、活动时间', '## 甲').replace('## 二、目标客群', '## 一、活动时间').replace('## 甲', '## 二、目标客群'), [`五节的先后不对，要照这样排：${FIVE}`]],
    ['名称对不上', (t) => t.replaceAll('养老理财体验周', '养老理财体验月'), ['找不到本体里写的名称：养老理财体验周']],
    ['权益对不上', (t) => t.replace('免收认购费', '认购费五折'), ['找不到本体里写的权益：认购指定养老理财产品免收认购费，并赠送一次一对一养老规划咨询']],
    ['披露语对不上', (t) => t.replace('投资须谨慎', '投资需谨慎'), ['找不到本体里写的披露语：理财非存款，产品有风险，投资须谨慎。']],
    ['几处一起报', (t) => t.replace('## 五、注意事项\n', '').replace('免收认购费', '认购费五折'), ['缺“五、注意事项”这一节', expect.stringContaining('找不到本体里写的权益')]],
  ])('%s', (_what, change, problems) => expect(after(change)).toEqual(problems));

  test('只差空白的算找得到', () => expect(after((t) => t.replace('免收认购费，并赠送', '免收认购费，\n  并赠送').replace('并赠送', ' 并赠送'))).toEqual([expect.stringContaining('权益')]));

  test('没有披露语的不查披露语', () => {
    const plain = semantics.campaigns.filter((c) => c.mandatoryDisclosure === null);
    expect(plain.length).toBeGreaterThan(0);
    expect(docProblems(plain, docs)).toEqual([]);
  });

  test('没有同名的文档', () => {
    const { [PENSION]: text, ...rest } = docs;
    expect(docProblems(semantics.campaigns, { ...rest, 'campaign_docs/pension.md': text! })).toEqual([
      { file: PENSION, line: null, at: '', message: '没有这份文档。养老理财体验周（PensionWeek）的口径是 rules/campaigns/pension_week.yaml，活动文档要同名' },
    ]);
  });
});

describe('下级客群', () => {
  const rules = readTree('rules', 'functions');
  /** 几个客群，写明上级和定义。返回报在哪个客群上、要加哪一条。 */
  function problemsWith(...added: [name: string, parents: string[], when: string][]): string[] {
    const classes = new Map(semantics.vocabulary.classes);
    const files = { ...rules };
    for (const [name, parents, when] of added) {
      const definedIn = `rules/segments/${name}.yaml`;
      classes.set(name, { ...classes.get('AffluentCustomer')!, name, label: `${name}客群`, definedIn, ancestors: [name, ...parents, 'Customer'], descendants: [name] });
      files[definedIn] = `segment: ${name}\nversion: 1\nsubject: Customer\nwhen: ${when}\n`;
    }
    const compiled = compileRules(parseRules(files), { ...semantics, vocabulary: { ...semantics.vocabulary, classes } });
    return looseSegments(compiled).map((p) => `${p.file} ${/\{is_a: \w+\}/.exec(p.message)![0]}`);
  }
  const YOUNG = '{path: age, op: "<", value: 40}';
  const ADD = 'rules/segments/Young.yaml {is_a: AffluentCustomer}';

  test('现有的客群都过。高频消费客户是持卡客户的下级，去掉引用的那一条就不过', () => {
    expect(problemsWith()).toEqual([]);
    const SPENDER = 'rules/segments/high_frequency_spender.yaml';
    const loose = compileRules(parseRules({ ...rules, [SPENDER]: rules[SPENDER]!.replace('    - {is_a: CreditCardHolder}\n', '') }), semantics);
    expect(looseSegments(loose).map((p) => [p.file, /\{is_a: \w+\}/.exec(p.message)![0]])).toEqual([[SPENDER, '{is_a: CreditCardHolder}']]);
  });

  test.each<[string, string, string[]]>([
    ['没有引用', `{all: [${YOUNG}]}`, [ADD]],
    ['写在“且”里', `{all: [${YOUNG}, {is_a: AffluentCustomer}]}`, []],
    ['写在套着的“且”里', `{all: [${YOUNG}, {all: [{is_a: AffluentCustomer}]}]}`, []],
    ['写在“或”里', `{any: [${YOUNG}, {is_a: AffluentCustomer}]}`, [ADD]],
    ['写在“且”里的“或”里', `{all: [${YOUNG}, {any: [{is_a: PayrollCustomer}, {is_a: AffluentCustomer}]}]}`, [ADD]],
    ['引用的是别的客群', `{all: [{is_a: PayrollCustomer}]}`, [ADD]],
  ])('%s', (_what, when, problems) => expect(problemsWith(['Young', ['AffluentCustomer'], when])).toEqual(problems));

  test('引用的客群自己引用了上级，也算；它引用在“或”里的不算', () => {
    const young: [string, string[], string] = ['Young', ['AffluentCustomer'], '{all: [{is_a: Saver}]}'];
    expect(problemsWith(young, ['Saver', [], `{all: [{is_a: AffluentCustomer}, ${YOUNG}]}`])).toEqual([]);
    expect(problemsWith(young, ['Saver', [], `{any: [{is_a: AffluentCustomer}, ${YOUNG}]}`])).toEqual([ADD]);
  });

  test('三级的只报断开的那一级', () => {
    const top: [string, string[], string] = ['Young', ['Saver', 'AffluentCustomer'], '{all: [{is_a: Saver}]}'];
    expect(problemsWith(top, ['Saver', ['AffluentCustomer'], '{all: [{is_a: AffluentCustomer}]}'])).toEqual([]);
    expect(problemsWith(top, ['Saver', ['AffluentCustomer'], `{all: [${YOUNG}]}`])).toEqual(['rules/segments/Saver.yaml {is_a: AffluentCustomer}']);
    expect(problemsWith(['Young', ['Saver', 'AffluentCustomer'], '{all: [{is_a: AffluentCustomer}]}'], ['Saver', ['AffluentCustomer'], '{all: [{is_a: AffluentCustomer}]}'])).toEqual(['rules/segments/Young.yaml {is_a: Saver}']);
  });

  test('报的话说得出谁是谁的下级', () => {
    const classes = new Map(semantics.vocabulary.classes);
    classes.set('PayrollCustomer', { ...classes.get('PayrollCustomer')!, ancestors: ['PayrollCustomer', 'AffluentCustomer', 'Customer'] });
    const compiled = compileRules(parseRules(rules), { ...semantics, vocabulary: { ...semantics.vocabulary, classes } });
    expect(looseSegments(compiled)).toEqual([{
      file: 'rules/segments/payroll.yaml', line: null, at: 'when',
      message: '本体里代发工资客户（PayrollCustomer）是财富客户（AffluentCustomer）的下级，定义却不保证属于上级。在最外层的 all 里加一条 {is_a: AffluentCustomer}',
    }]);
  });
});
