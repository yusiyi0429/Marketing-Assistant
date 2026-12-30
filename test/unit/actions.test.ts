// 动作定义的检查：现有的三个全部通过；改错一处，报错说得出文件、行、位置和原因。
import { describe, expect, test } from 'vitest';
import { compileActions, type Action } from '../../src/actions/compile.ts';
import { RuleProblems } from '../../src/rules/load.ts';
import { readSemantics, readTree } from '../fixtures.ts';

const semantics = readSemantics();
const files = readTree('actions');
const [OPT_OUT, CONTACT, FEEDBACK] = ['actions/opt_out.yaml', 'actions/log_contact.yaml', 'actions/log_feedback.yaml'];

function problemsOf(changed: Record<string, string>): string[] {
  try {
    compileActions(changed, semantics);
    return [];
  } catch (e) {
    if (!(e instanceof RuleProblems)) throw e;
    return e.message.split('\n');
  }
}

describe('现有的三个动作', () => {
  const actions = new Map(compileActions(files, semantics).map((a) => [a.action, a]));

  test('登记谢绝营销：改客户自己的一列，已经是的不能再登记', () => {
    expect(actions.get('opt_out')).toMatchObject({
      label: '登记谢绝营销', assistant: true, on: { class: 'Customer', table: 'customer', key: 'customer_id' },
      params: [{ name: 'quote', type: 'text', label: '客户原话', comment: null, optional: false }],
      requires: [{ column: 'marketing_opt_out', value: false, message: '这位客户已经登记过谢绝营销' }],
      effects: [{ kind: 'update', class: 'Customer', table: 'customer', key: 'customer_id', set: [{ property: 'marketingOptOut', column: 'marketing_opt_out', value: { literal: true } }] }],
    } satisfies Partial<Action>);
  });

  test('登记电话触达：新增一条触达，一通来电一次，助手不能提议', () => {
    expect(actions.get('log_contact')).toMatchObject({
      assistant: false, params: [], requires: [{ oncePerCall: true, message: '这通来电已经登记过触达' }],
      effects: [{
        kind: 'create', class: 'Contact', table: 'contact', key: 'contact_id',
        set: [
          { property: 'contactOf', column: 'customer_id', value: { from: 'customer' } },
          { property: 'channel', column: 'channel', value: { literal: 'phone' } },
          { property: 'contactDate', column: 'contact_date', value: { from: 'today' } },
          { property: 'connected', column: 'connected', value: { literal: true } },
        ],
      }],
    } satisfies Partial<Action>);
  });

  test('记反馈：参数的中文名和取值照本体，口径的编号和版本由程序填', () => {
    const { params, effects } = actions.get('log_feedback')!;
    expect(params).toMatchObject([
      { name: 'campaign', type: 'campaign', label: '活动', optional: false },
      { name: 'outcome', type: 'choice', label: '客户的答复', optional: false },
      { name: 'note', type: 'text', label: '备注', optional: true },
    ]);
    const outcome = params.find((p) => p.type === 'choice')!;
    expect(Object.fromEntries(outcome.choices.map((c) => [c.code, c.label]))).toEqual({ accepted: '采纳', declined: '婉拒', callback: '回拨', not_mentioned: '未提及' });
    expect(Object.fromEntries(effects[0]!.set.map((s) => [s.column, s.value]))).toEqual({
      customer_id: { from: 'customer' }, session_id: { from: 'call' }, campaign: { param: 'campaign' }, rule_id: { param: 'campaign', part: 'rule' },
      rule_version: { param: 'campaign', part: 'version' }, outcome: { param: 'outcome' }, note: { param: 'note' }, feedback_date: { from: 'today' },
    });
  });

  test('以前的发布里没有动作，不算错', () => {
    expect(compileActions({ 'rules/segments/payroll.yaml': '', 'ontology/bank.ttl': '' }, semantics)).toEqual([]);
  });
});

type Case = [what: string, file: string, from: string, to: string, ...problems: string[]];
describe('写错一处', () => {
  test.each<Case>([
    ['多了字段', CONTACT, 'on: Customer', 'on: Customer\nundo: true', '2  出现未知的键(key): "undo"'],
    ['和查询工具重名', CONTACT, 'action: log_contact', 'action: explain', '2  action  explain 是查询工具的名字，换一个', '2  action  文件名要和动作名相同，应当是 actions/explain.yaml'],
    ['比较符只有等于', OPT_OUT, 'op: "="', 'op: "!="', '10  requires[0].op  无效输入：期望 "="'],
    ['文件名和动作名不同', CONTACT, 'action: log_contact', 'action: add_contact', '2  action  文件名要和动作名相同，应当是 actions/add_contact.yaml'],
    ['改的属性本体里没有', OPT_OUT, 'update: {marketingOptOut: true}', 'update: {optOut: true}', '12  effects[0].update.optOut  本体里没有属性 optOut'],
    ['改了别的对象的属性', OPT_OUT, 'update: {marketingOptOut: true}', 'update: {channel: phone}', '12  effects[0].update.channel  channel（触达渠道）是触达记录的属性，这里的对象是客户'],
    ['改了推出来的属性', OPT_OUT, 'update: {marketingOptOut: true}', 'update: {age: 60}', '12  effects[0].update.age  age（年龄）没有绑定到数据'],
    ['值的类型不对', OPT_OUT, 'update: {marketingOptOut: true}', 'update: {marketingOptOut: "是"}', '12  effects[0].update.marketingOptOut  "是" 不对，要写true 或 false'],
    ['条件里的值类型不对', OPT_OUT, 'value: false', 'value: 0', '10  requires[0].value  0 不对，要写true 或 false'],
    ['枚举里没有这个取值', CONTACT, 'channel: phone', 'channel: fax', '11  effects[0].set.channel  没有 fax 这个取值，可以写 app、phone、sms'],
    ['超出取值范围', OPT_OUT, 'update: {marketingOptOut: true}', 'update: {riskLevel: 9}', '12  effects[0].update.riskLevel  9 超出了范围'],
    ['新增的类本体里没有', CONTACT, 'create: Contact', 'create: Visit', '10  effects[0].create  本体里没有类 Visit'],
    ['新增的类没有绑定', CONTACT, 'create: Contact', 'create: Campaign', '10  effects[0].create  Campaign（营销活动）没有绑定到数据'],
    ['新增的记录没有单独的编号', CONTACT, 'create: Contact', 'create: MonthlyAsset', '10  effects[0].create  MonthlyAsset（月资产记录）没有单独的编号，不能用动作新增'],
    ['缺必填的属性', CONTACT, ', contactDate: $today', '', '11  effects[0].set  缺 contactDate（触达日期），它是必填的'],
    ['没有写是哪位客户的', CONTACT, 'contactOf: $customer, ', '', '11  effects[0].set  缺 contactOf（触达对象），它是必填的'],
    ['指向别的对象的写死了', CONTACT, 'contactOf: $customer', 'contactOf: 42', '11  effects[0].set.contactOf  contactOf（触达对象）指向客户，不能写死，要写 $ 开头的引用'],
    ['引用不认识', CONTACT, '$today', '$tomorrow',
      '11  effects[0].set.contactDate  不认识 $tomorrow。可以写 $customer、$call、$today、$<参数名>，活动参数还可以写 $<参数名>.rule 和 $<参数名>.version'],
    ['引用的类型不对', CONTACT, '$today', '$call', '11  effects[0].set.contactDate  $call 和 contactDate（触达日期）不是同一种值'],
    ['把别的文字填进枚举', FEEDBACK, 'outcome: $outcome', 'outcome: $note',
      '16  effects[0].set.outcome  $note 和 outcome（客户的答复）不是同一种值', '16  effects[0].set.outcome  outcome（客户的答复）是必填的，参数 $note 却可以不填'],
    ['必填的属性用了可以不填的参数', FEEDBACK, 'outcome: {type: outcome}', 'outcome: {type: outcome, optional: true}',
      '16  effects[0].set.outcome  outcome（客户的答复）是必填的，参数 $outcome 却可以不填'],
    ['参数的类型不认识', FEEDBACK, '{type: note, optional: true}', '{type: age}',
      '10  params.note.type  不认识 age。可以写 string、Campaign，或者取值是文字的属性名',
      '17  effects[0].set.note  不认识 $note。可以写 $customer、$call、$today、$<参数名>，活动参数还可以写 $<参数名>.rule 和 $<参数名>.version'],
    ['文字参数没有写名字', OPT_OUT, 'quote: {type: string, label: 客户原话}', 'quote: {type: string}', '8  params.quote  文字参数在本体里没有名字，要写 label'],
    ['参数用了保留的名字', OPT_OUT, 'quote: {type: string', 'call: {type: string', '8  params.call  call 是保留的名字，换一个'],
  ])('%s', (_what, file, from, to, ...problems) => {
    expect(files[file], `${file} 里没有 ${from}`).toContain(from);
    expect(problemsOf({ ...files, [file]: files[file]!.replace(from, () => to) })).toEqual(problems.map((p) => `${file}:${p}`));
  });

  test('放错了地方，扩展名不对', () => {
    expect(problemsOf({ ...files, 'actions/bank/opt_out.yaml': files[OPT_OUT!]!, 'actions/readme.md': '' })).toEqual([
      'actions/bank/opt_out.yaml  动作文件直接放在 actions/ 下，扩展名是 .yaml', 'actions/readme.md  动作文件直接放在 actions/ 下，扩展名是 .yaml',
    ]);
  });
});
