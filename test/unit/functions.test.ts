// 函数：口径里的汇总起了名字，口径只写引用。引用读进来就展开，要和直接写汇总一模一样；起草出来的反过来换成引用。
// 定义或者引用写错一处，报错说得出文件、行、位置和原因。
import { describe, expect, test } from 'vitest';
import { parse, stringify } from 'yaml';
import { compileRules } from '../../src/rules/compile.ts';
import { collapse } from '../../src/rules/functions.ts';
import { generate } from '../../src/rules/generate.ts';
import { parseRules, RuleProblems, type RuleSet } from '../../src/rules/load.ts';
import type { Condition } from '../../src/rules/schema.ts';
import { readSemantics, readTree } from '../fixtures.ts';

const semantics = readSemantics();
const docs = readTree('campaign_docs');
const files = readTree('rules', 'functions');
const { functions } = parseRules(files);

const CONTACTS = 'functions/phone_contacts.yaml';
const SPEND_TOTAL = 'functions/card_spend_total.yaml';
const ASSETS = 'functions/average_assets.yaml';
const WEALTH_POLICY = 'rules/policies/wealth_campaign.yaml';
const REACTIVATION = 'rules/campaigns/card_reactivation.yaml';

/** 照存发布时的规矩检查，每个问题一行。 */
function problemsOf(changed: Record<string, string>, forRelease = true): string[] {
  try {
    compileRules(parseRules(changed, { forRelease }), semantics, docs);
    return [];
  } catch (e) {
    if (!(e instanceof RuleProblems)) throw e;
    return e.message.split('\n');
  }
}
const generated = (rules: RuleSet) => generate(compileRules(rules, semantics), semantics.vocabulary.enumValues, '2026-12-28');

const connected = (days: number) => ({ link: 'hasContact', where: { all: [{ path: 'channel', op: '=', value: 'phone' }, { path: 'connected', op: '=', value: true }, { path: 'daysSinceContact', op: '<', value: days }] } });
const phone = (days: number) => ({ link: 'hasContact', where: { all: [{ path: 'channel', op: '=', value: 'phone' }, { path: 'daysSinceContact', op: '<', value: days }] } });
const spent = (days: number) => ({ link: 'hasTransaction', where: { all: [{ path: 'kind', op: '=', value: 'card_spend' }, { path: 'daysSinceTxn', op: '<', value: days }] } });

describe('现有的七个', () => {
  test('定义都通过检查，口径里的汇总全是引用', () => {
    expect(functions.map((f) => f.rule.function)).toEqual(['average_assets', 'card_spend_count', 'card_spend_total', 'connected_calls', 'demand_deposit_total', 'phone_contacts', 'platinum_card_count']);
    expect(problemsOf(files)).toEqual([]);
  });

  // 右边照函数的意思手写，不从定义推
  test.each<[string, object]>([
    ['{function: phone_contacts, with: {days: 30}, op: ">=", value: 2}', { count: { ...phone(30), op: '>=', value: 2 } }],
    ['{function: connected_calls, with: {days: 30}, op: ">=", value: 2}', { count: { ...connected(30), op: '>=', value: 2 } }],
    ['{function: card_spend_count, with: {days: 90}, op: "=", value: 0}', { count: { ...spent(90), op: '=', value: 0 } }],
    ['{function: card_spend_total, with: {days: 7}, op: between, value: [100, 200]}', { sum: { path: 'txnAmount', ...spent(7), op: 'between', value: [100, 200] } }],
    ['{function: demand_deposit_total, op: "<", value: 1000}', { sum: { link: 'holds', path: 'amount', where: { all: [{ path: 'ofProduct', is_a: 'DemandDeposit' }] }, op: '<', value: 1000 } }],
    ['{function: average_assets, with: {months: 6}, op: ">=", value: 1}', { avg: { link: 'hasMonthlyAsset', path: 'avgAum', where: { all: [{ path: 'monthsAgo', op: 'between', value: [1, 6] }] }, op: '>=', value: 1 } }],
  ])('%s，展开和换回来', (call, inline) => {
    const policy = `policy: Any\napplies_to: Campaign\nversion: 1\nsubject: Customer\nunless:\n  any:\n    - ${call}\n`;
    const { policies } = parseRules({ ...readTree('functions'), 'rules/policies/any.yaml': policy });
    expect(policies[0]!.rule.unless).toEqual({ any: [inline] });
    expect(collapse(inline as Condition, functions)).toEqual(parse(call));
  });

  test('以前的发布没有 functions/，汇总直接写在口径里：读得进来，生成的一个字不差', () => {
    const unordered = parseRules(Object.fromEntries(Object.entries(files).map(([file, text]) => [file, text.replace(/^order: .*\n/m, '')]))); // 也没有名单的排法
    const { campaigns, segments, policies } = unordered;
    const older = Object.fromEntries([...campaigns, ...segments, ...policies].map((f) => [f.file, stringify(f.rule)]));
    expect(older[WEALTH_POLICY]).toContain('link: hasContact');
    expect(generated(parseRules(older))).toEqual(generated(unordered));
  });
});

test.each<[string, object]>([
  ['少一个条件', { count: { link: 'hasTransaction', where: { all: [{ path: 'daysSinceTxn', op: '<', value: 90 }] }, op: '=', value: 0 } }],
  ['参数超出了范围', { count: { ...phone(400), op: '>=', value: 2 } }],
  ['比较符不同', { count: { ...phone(30), where: { all: [{ path: 'channel', op: '=', value: 'phone' }, { path: 'daysSinceContact', op: '<=', value: 30 }] }, op: '>=', value: 2 } }],
  ['算法不同', { max: { path: 'txnAmount', ...spent(30), op: '>=', value: 5000 } }],
])('和哪个函数都不一样的，原样留着：%s', (_what, inline) => {
  expect(collapse(inline as Condition, functions)).toBe(inline);
});

test('且、或里面的都换；最外面的引文留着，where 里的不留', () => {
  const [calls, spends] = [{ count: { ...phone(30), op: '>=', value: 2 }, quote: '外面' }, { count: { ...spent(90), op: '=', value: 0 } }];
  calls.count.where.all[0] = { ...calls.count.where.all[0]!, quote: '里面' } as never;
  expect(collapse({ any: [calls, { all: [spends] }] } as Condition, functions)).toEqual({ any: [
    { function: 'phone_contacts', with: { days: 30 }, op: '>=', value: 2, quote: '外面' }, { all: [{ function: 'card_spend_count', with: { days: 90 }, op: '=', value: 0 }] },
  ] });
});

type Case = [what: string, file: string, from: string, to: string, ...problems: string[]];
const check = (_what: string, file: string, from: string, to: string, ...problems: string[]) => {
  expect(files[file], `${file} 里没有 ${from}`).toContain(from);
  expect(problemsOf({ ...files, [file]: files[file]!.replace(from, () => to) })).toEqual(problems.map((p) => `${file}:${p}`));
};

describe('定义写错一处，引用它的地方不跟着报', () => {
  test.each<Case>([
    ['文件名和函数名不同', CONTACTS, 'function: phone_contacts', 'function: phone_calls', '1  function  文件名要和函数名相同，应当是 functions/phone_calls.yaml'],
    ['没有说明', CONTACTS, 'description: 只数电话，短信和手机银行推送不算\n', '', '1  description  无效输入：期望 string，实际接收 undefined'],
    ['算出来的还要比较', CONTACTS, '    link: hasContact', '    link: hasContact\n    op: ">="\n    value: 2', '9  compute.count  出现未知的键(key): "op", "value"'],
    ['参数的类型不认识', CONTACTS, 'type: integer', 'type: decimal', '6  params.days.type  无效输入：期望 "integer"'],
    ['参数的范围写反', CONTACTS, 'min: 1, max: 365', 'min: 365, max: 1', '6  params.days  最小值大于最大值'],
    ['标签里没有写参数', CONTACTS, '近 {days} 天电话', '近期电话', '2  label  要写上 {days}，不然看不出算的是哪一段'],
    ['标签里的参数没有声明', CONTACTS, '近 {days} 天', '近 {days} 天{hours} 小时', '2  label  没有参数 hours'],
    ['算法里的参数没有声明', CONTACTS, 'value: $days', 'value: $dayz', '13  compute.count.where.all[1].value  没有参数 dayz', '6  params.days  算法里没有用到'],
    ['用了本体里没有的属性', CONTACTS, 'path: channel', 'path: chanel', '12  compute.count.where.all[0].path  本体里没有属性 chanel'],
    ['用了别的对象的关联', CONTACTS, 'link: hasContact', 'link: contactOf', '9  compute.count.link  contactOf（触达对象）是触达记录的属性，这里的对象是客户'],
    ['参数和属性的类型不同', CONTACTS, 'value: phone', 'value: $days',
      '12  compute.count.where.all[0].value  1 不对，要写字符串（days 取 1 时）'],
    ['日期不能求和', SPEND_TOTAL, 'path: txnAmount', 'path: txnDate', '10  compute.sum.path  txnDate（交易日期）不能用在 sum 里'],
    ['参数取最小时不成立', ASSETS, 'min: 1', 'min: 0', '13  compute.avg.where.all[0].value  between 要写成 [小, 大] 两个值（months 取 0 时）'],
    ['参数取最大时不成立', CONTACTS, 'max: 365', 'max: 400000', '13  compute.count.where.all[1].value  400000 超出了范围，最小是 -365000，最大是 365000（days 取 400000 时）'],
    ['写了引文', CONTACTS, 'value: phone}', 'value: phone, quote: 电话}', '12  compute.count.where.all[0].quote  只有活动口径能写 quote，这里没有可以核对的文档'],
  ])('%s', check);

  test('放错了地方，扩展名不对', () => {
    expect(problemsOf({ ...files, 'functions/bank/phone.yaml': files[CONTACTS]!, 'functions/readme.md': '' })).toEqual([
      'functions/bank/phone.yaml  函数文件直接放在 functions/ 下，扩展名是 .yaml', 'functions/readme.md  函数文件直接放在 functions/ 下，扩展名是 .yaml',
    ]);
  });

  // 名字对不上时，引用不管照哪个写，都只报定义
  const { [CONTACTS]: contacts, ...others } = files as Record<string, string>;
  const renamed = (text: string) => text.replaceAll('phone_contacts', 'phone_calls');
  test.each<[string, Record<string, string>, string]>([
    ['只有文件名没有改', { ...Object.fromEntries(Object.entries(others).map(([path, text]) => [path, renamed(text)])), [CONTACTS]: renamed(contacts!) },
      'functions/phone_contacts.yaml:1  function  文件名要和函数名相同，应当是 functions/phone_calls.yaml'],
    ['只改了文件名', { ...others, 'functions/phone_calls.yaml': contacts! }, 'functions/phone_calls.yaml:1  function  文件名要和函数名相同，应当是 functions/phone_contacts.yaml'],
    ['扩展名写成 .yml', { ...others, 'functions/phone_contacts.yml': contacts! }, 'functions/phone_contacts.yml  函数文件直接放在 functions/ 下，扩展名是 .yaml'],
  ])('%s', (_what, changed, problem) => {
    expect(problemsOf(changed)).toEqual([problem]);
  });
});

describe('引用写错一处', () => {
  test.each<Case>([
    ['没有这个函数', WEALTH_POLICY, 'connected_calls', 'sms_contacts',
      '8  unless.any[0].function  functions/ 里没有 sms_contacts，可以写 average_assets、card_spend_count、card_spend_total、connected_calls、demand_deposit_total、phone_contacts、platinum_card_count'],
    ['缺参数', WEALTH_POLICY, ', with: {days: 30}', '', '8  unless.any[0].with  缺参数 days（天数）'],
    ['多了参数', WEALTH_POLICY, '{days: 30}', '{days: 30, channel: sms}', '8  unless.any[0].with.channel  connected_calls 没有参数 channel'],
    ['参数不是整数', WEALTH_POLICY, '{days: 30}', '{days: "30"}', '8  unless.any[0].with.days  "30" 不对，要写整数'],
    ['参数是小数', WEALTH_POLICY, '{days: 30}', '{days: 1.5}', '8  unless.any[0].with.days  1.5 不对，要写整数'],
    ['参数太小', WEALTH_POLICY, '{days: 30}', '{days: 0}', '8  unless.any[0].with.days  0 超出了范围，最小是 1，最大是 365'],
    ['参数太大', WEALTH_POLICY, '{days: 30}', '{days: 366}', '8  unless.any[0].with.days  366 超出了范围，最小是 1，最大是 365'],
    ['多了字段', WEALTH_POLICY, 'with: {days: 30}', 'days: 30', '8  unless.any[0]  出现未知的键(key): "days"'],
    ['比较的值类型不对', WEALTH_POLICY, 'value: 2}', 'value: "2"}', '8  unless.any[0].value  "2" 不对，要写整数'],
    ['比较符和值不配', WEALTH_POLICY, 'op: ">="', 'op: between', '8  unless.any[0].op  between 和 in 要配一个列表，其余的配单个值'],
    ['放进了 where', REACTIVATION, '{path: ofProduct, is_a: CreditCard}', '{function: phone_contacts, with: {days: 30}, op: ">=", value: 2}',
      '12  when.all[0].exists.where.all[0]  函数只能直接写在客户这一层，不能放进 where'],
    ['活动口径里缺引文', REACTIVATION, ', quote: "最近 90 天一笔消费都没有"', '', '14  when.all[1]  缺 quote：活动口径的每一条都要有文档里的原句'],
    ['引文和文档差一个字', REACTIVATION, '最近 90 天一笔消费都没有', '最近 60 天一笔消费都没有', '14  when.all[1].quote  campaign_docs/card_reactivation.md 里找不到这句原文：最近 60 天一笔消费都没有'],
  ])('%s', check);
});

test('引用没有写在 all、any 下面，不说文件里没有的字段', () => {
  const file = 'rules/segments/affluent.yaml';
  const bare = files[file]!.replace(/when:[^]*/, () => 'when: {function: average_assets, with: {months: 3}, op: ">=", value: 500000}\n');
  expect(problemsOf({ ...files, [file]: bare })).toEqual([
    `${file}:4  when.all  无效输入：期望 数组，实际接收 undefined`, `${file}:4  when  出现未知的键(key): "function", "with", "op", "value"`,
  ]);
});

describe('存发布时，口径里的汇总只能是引用', () => {
  /** 理财类策略里的频控换成 text，每行往里缩四格。 */
  const capped = (text: string) => ({ ...files, [WEALTH_POLICY]: files[WEALTH_POLICY]!.replace(/- \{function: connected_calls.*/, () => text.replaceAll('\n', '\n    ')) });
  const CALLS = `- count:
    link: hasContact
    where:
      all:
        - {path: channel, op: "=", value: phone}
        - {path: connected, op: "=", value: true}
        - {path: daysSinceContact, op: "<", value: 30}
    op: ">="
    value: 2`;
  const refused = (advice: string, line = 9, at = 'unless.any[0].count') => [`${WEALTH_POLICY}:${line}  ${at}  汇总要引用函数，${advice}`];
  const WRITE_THIS = '写成 {function: connected_calls, with: {days: 30}, op: ">=", value: 2}';
  const LOOK_FIRST = '先看 functions/connected_calls.yaml、functions/phone_contacts.yaml 能不能用，条件对不上再加一个';

  test('有现成的函数，说出该怎么写；以前的发布里这样写着，生成的一样', () => {
    expect(problemsOf(capped(CALLS))).toEqual(refused(WRITE_THIS));
    expect(generated(parseRules(capped(CALLS)))).toEqual(generated(parseRules(files)));
  });

  test.each<[string, string, string[]]>([
    ['where 里有引文', CALLS.replace('value: phone}', 'value: phone, quote: 电话}'), refused(WRITE_THIS)],
    ['条件换了先后', CALLS.replace(/( +- .*)\n( +- .*)/, '$2\n$1'), refused(LOOK_FIRST)],
    ['参数超出了范围', CALLS.replace('value: 30}', 'value: 400}'), refused(LOOK_FIRST)],
    ['数的是别的记录', CALLS.replace('hasContact', 'hasMonthlyAsset').replace(/( +- .*)\n( +- .*)\n( +- .*)/, '        - {path: monthsAgo, op: "<", value: 3}'), refused('functions/ 里没有算这个的，先加一个')],
    ['在里层的“或”里', `- all:\n    - any:\n${CALLS.replaceAll(/^/gm, '        ')}`, refused(WRITE_THIS, 11, 'unless.any[0].all[0].any[0].count')],
  ])('%s', (_what, text, problems) => {
    expect(problemsOf(capped(text))).toEqual(problems);
  });

  test('函数自己没有写对，不叫人再加一个', () => {
    const broken = ['functions/connected_calls.yaml', CONTACTS];
    expect(problemsOf({ ...capped(CALLS), ...Object.fromEntries(broken.map((file) => [file, files[file]!.replace('min: 1,', 'min: 400,')])) })).toEqual([
      ...broken.map((file) => `${file}:6  params.days  最小值大于最大值`), ...refused('functions/ 里有没写对的，先改好'),
    ]);
  });

  test('活动口径里的，提醒引文照旧', () => {
    const inline = '- count: {link: hasTransaction, where: {all: [{path: kind, op: "=", value: card_spend}, {path: daysSinceTxn, op: "<", value: 90}]}, op: "=", value: 0}\n      quote: "最近 90 天一笔消费都没有"';
    expect(problemsOf({ ...files, [REACTIVATION]: files[REACTIVATION]!.replace(/- \{function.*/, () => inline) })).toEqual([
      `${REACTIVATION}:14  when.all[1].count  汇总要引用函数，写成 {function: card_spend_count, with: {days: 90}, op: =, value: 0}，quote 照旧`,
    ]);
  });

  test.each([
    ['忘了短横', files[WEALTH_POLICY]!.replace(/  any:[^]*/, () => `  any:\n  ${CALLS.slice(2)}\n`)],
    ['旁边多了一个 all', capped(`${CALLS}\n  all: {path: age, op: ">", value: 60}`)[WEALTH_POLICY]!],
    ['旁边的 all 里有一条空的', capped(`${CALLS}\n  all:\n    -`)[WEALTH_POLICY]!],
  ])('结构写错的，和别的结构错误报得一样：%s', (_what, text) => {
    const broken = { ...files, [WEALTH_POLICY]: text };
    expect(problemsOf(broken)).not.toEqual([]);
    expect(problemsOf(broken)).toEqual(problemsOf(broken, false));
  });

  test('缩进写错、聚合是空的，照样说得出哪一行', () => {
    const empty = files[WEALTH_POLICY]!.replace(/- \{function: connected_calls.*/, () => '- count:\n      link: hasContact');
    expect(problemsOf({ ...files, [WEALTH_POLICY]: empty })).toEqual([
      `${WEALTH_POLICY}:8  unless.any[0].count  无效输入：期望 object，实际接收 空值(null)`, `${WEALTH_POLICY}:8  unless.any[0]  出现未知的键(key): "link"`,
    ]);
  });
});
