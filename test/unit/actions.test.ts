// 动作定义的检查：现有的五个全部通过；改错一处，报错说得出文件、行、位置和原因。
import { describe, expect, test } from 'vitest';
import { compileActions, type Action } from '../../src/actions/compile.ts';
import { RuleProblems } from '../../src/rules/load.ts';
import { readSemantics, readTree } from '../fixtures.ts';

const semantics = readSemantics();
const files = readTree('actions');
const [OPT_OUT, CONTACT, FEEDBACK, SCHEDULE, INQUIRY] = ['actions/opt_out.yaml', 'actions/log_contact.yaml', 'actions/log_feedback.yaml', 'actions/schedule_contact.yaml', 'actions/log_inquiry.yaml'];

function problemsOf(changed: Record<string, string>): string[] {
  try {
    compileActions(changed, semantics);
    return [];
  } catch (e) {
    if (!(e instanceof RuleProblems)) throw e;
    return e.message.split('\n');
  }
}

describe('现有的五个动作', () => {
  const actions = new Map(compileActions(files, semantics).map((a) => [a.action, a]));

  test('登记谢绝营销：改客户自己的一列，已经是的不能再登记', () => {
    expect(actions.get('opt_out')).toMatchObject({
      label: '登记谢绝营销', assistant: true, on: { class: 'Customer', table: 'customer', key: 'customer_id' },
      params: [{ name: 'quote', type: 'text', label: '客户原话', comment: null, optional: false }],
      requires: [{ column: 'marketing_opt_out', value: false, message: '这位客户已经登记过谢绝营销' }],
      effects: [{ kind: 'update', class: 'Customer', table: 'customer', key: 'customer_id', set: [{ property: 'marketingOptOut', column: 'marketing_opt_out', value: { literal: true } }] }],
    } satisfies Partial<Action>);
  });

  test('登记联系：新增一条触达，写明接通没有。只在主动联系时用，一次谈话一次，助手不能提议', () => {
    expect(actions.get('log_contact')).toMatchObject({
      label: '登记联系', kind: 'outreach', assistant: false,
      params: [{ name: 'connected', type: 'boolean', label: '接通', comment: expect.stringContaining('电话打通了没有'), optional: false }], requires: [{ oncePerCall: true, message: '这次谈话已经登记过联系' }],
      effects: [{
        kind: 'create', class: 'Contact', table: 'contact', key: 'contact_id',
        set: [
          { property: 'contactOf', column: 'customer_id', value: { from: 'customer' } },
          { property: 'channel', column: 'channel', value: { literal: 'phone' } },
          { property: 'contactDate', column: 'contact_date', value: { from: 'today' } },
          { property: 'connected', column: 'connected', value: { param: 'connected' } },
        ],
      }],
    } satisfies Partial<Action>);
  });

  test('记反馈：参数的中文名和取值照本体，约时间不在这里选，口径的编号和版本由程序填', () => {
    const { params, effects } = actions.get('log_feedback')!;
    expect(params).toMatchObject([
      { name: 'campaign', type: 'campaign', label: '活动', optional: false },
      { name: 'outcome', type: 'choice', label: '客户的答复', optional: false },
      { name: 'decline_reason', type: 'choice', label: '婉拒原因', optional: true },
      { name: 'note', type: 'text', label: '备注', optional: true },
    ]);
    const choices = params.flatMap((p) => (p.type === 'choice' ? [Object.fromEntries(p.choices.map((c) => [c.code, c.label]))] : []));
    expect(choices).toEqual([
      { accepted: '采纳', declined: '婉拒', not_mentioned: '未提及' },
      { not_needed: '暂时不需要', low_return: '收益或利率不满意', term_mismatch: '期限不合适', elsewhere: '已经在别的银行办了', risk_worry: '担心风险', other: '其他' },
    ]);
    expect(Object.fromEntries(effects[0]!.set.map((s) => [s.column, s.value]))).toEqual({
      customer_id: { from: 'customer' }, session_id: { from: 'call' }, campaign: { param: 'campaign' }, rule_id: { param: 'campaign', part: 'rule' },
      rule_version: { param: 'campaign', part: 'version' }, outcome: { param: 'outcome' }, decline_reason: { param: 'decline_reason' }, note: { param: 'note' }, feedback_date: { from: 'today' },
    });
  });

  test('约下次联系：日期、时间照本体的名字，哪一种谈话由会话带；选了活动的多记一条反馈', () => {
    const { params, effects } = actions.get('schedule_contact')!;
    expect(params.map((p) => [p.name, p.type, p.label, p.optional])).toEqual([
      ['date', 'date', '约定日期', false], ['time', 'time', '约定时间', true], ['campaign', 'campaign', '活动', true], ['reason', 'text', '事由', false],
    ]);
    expect(effects.map((e) => [e.class, e.when])).toEqual([['Appointment', undefined], ['Feedback', 'campaign']]);
    expect(effects[0]!.set.find((s) => s.column === 'kind')!.value).toEqual({ from: 'kind' });
    expect(effects[1]!.set.find((s) => s.column === 'outcome')!.value).toEqual({ literal: 'callback' });
  });

  test('记咨询：只在客户来问时用。产品填名字，三样需要从会话里取；记想买的要核对能不能卖，约时间只有页面能填', () => {
    expect(actions.get('log_inquiry')).toMatchObject({
      label: '记咨询', kind: 'inquiry', assistant: true,
      params: [
        { name: 'product', type: 'product', label: '产品', optional: true },
        { name: 'answer', type: 'choice', label: '咨询的答复', optional: false, pageOnly: ['callback'] },
      ],
      requires: [{ canBuy: 'product', when: { answer: 'wanted' }, message: '这款产品不能卖给这位客户' }],
    } satisfies Partial<Record<keyof Action, unknown>>);
    const { params, effects } = actions.get('log_inquiry')!;
    expect(params.flatMap((p) => (p.type === 'choice' ? [Object.fromEntries(p.choices.map((c) => [c.code, c.label]))] : []))).toEqual([{ wanted: '想买', thinking: '再想想', callback: '约时间' }]);
    expect(effects.map((e) => [e.kind, e.table, Object.fromEntries(e.set.map((s) => [s.column, s.value]))])).toEqual([['create', 'inquiry', {
      customer_id: { from: 'customer' }, session_id: { from: 'call' }, amount: { from: 'needs.amount' }, needed_in: { from: 'needs.needed_in' }, fluctuation: { from: 'needs.fluctuation' },
      product_id: { param: 'product', part: 'id' }, answer: { param: 'answer' },
    }]]);
  });

  test('以前的写法照认：经办写坐席，接通写死', () => {
    const older = files[CONTACT!]!.replace('by: 客户经理', 'by: 坐席').replace(/^kind: .*\n/m, '').replace(/^params:\n.*\n/m, '').replace('$connected', 'true');
    const [action] = compileActions({ [CONTACT!]: older }, semantics);
    expect([action!.kind, action!.params, action!.effects[0]!.set.at(-1)!.value]).toEqual([undefined, [], { literal: true }]);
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
    ['枚举里没有这个取值', CONTACT, 'channel: phone', 'channel: fax', '14  effects[0].set.channel  没有 fax 这个取值，可以写 app、phone、sms'],
    ['超出取值范围', OPT_OUT, 'update: {marketingOptOut: true}', 'update: {riskLevel: 9}', '12  effects[0].update.riskLevel  9 超出了范围'],
    ['新增的类本体里没有', CONTACT, 'create: Contact', 'create: Visit', '13  effects[0].create  本体里没有类 Visit'],
    ['新增的类没有绑定', CONTACT, 'create: Contact', 'create: Campaign', '13  effects[0].create  Campaign（营销活动）没有绑定到数据'],
    ['新增的记录没有单独的编号', CONTACT, 'create: Contact', 'create: MonthlyAsset', '13  effects[0].create  MonthlyAsset（月资产记录）没有单独的编号，不能用动作新增'],
    ['缺必填的属性', CONTACT, ', contactDate: $today', '', '14  effects[0].set  缺 contactDate（触达日期），它是必填的'],
    ['没有写是哪位客户的', CONTACT, 'contactOf: $customer, ', '', '14  effects[0].set  缺 contactOf（触达对象），它是必填的'],
    ['指向别的对象的写死了', CONTACT, 'contactOf: $customer', 'contactOf: 42', '14  effects[0].set.contactOf  contactOf（触达对象）指向客户，不能写死，要写 $ 开头的引用'],
    ['引用不认识', CONTACT, '$today', '$tomorrow',
      '14  effects[0].set.contactDate  不认识 $tomorrow。可以写 $customer、$call、$today、$kind、$needs.amount、$needs.needed_in、$needs.fluctuation、$<参数名>，活动参数还可以写 $<参数名>.rule 和 $<参数名>.version'],
    ['引用的类型不对', CONTACT, '$today', '$call', '14  effects[0].set.contactDate  $call 和 contactDate（触达日期）不是同一种值'],
    ['把别的文字填进枚举', FEEDBACK, 'outcome: $outcome', 'outcome: $note',
      '17  effects[0].set.outcome  $note 和 outcome（客户的答复）不是同一种值', '17  effects[0].set.outcome  outcome（客户的答复）是必填的，参数 $note 却可以不填'],
    ['必填的属性用了可以不填的参数', FEEDBACK, 'outcome: {type: outcome, except: [callback]}', 'outcome: {type: outcome, optional: true}',
      '17  effects[0].set.outcome  outcome（客户的答复）是必填的，参数 $outcome 却可以不填'],
    ['参数的类型不认识', FEEDBACK, '{type: note, optional: true}', '{type: age}',
      '11  params.note.type  不认识 age。可以写 string、date、time、boolean、Campaign、Product，或者取值是文字、日期、时间、是否的属性名',
      '19  effects[0].set.note  不认识 $note。可以写 $customer、$call、$today、$kind、$needs.amount、$needs.needed_in、$needs.fluctuation、$<参数名>，活动参数还可以写 $<参数名>.rule 和 $<参数名>.version'],
    ['文字参数没有写名字', OPT_OUT, 'quote: {type: string, label: 客户原话}', 'quote: {type: string}', '8  params.quote  文字参数在本体里没有名字，要写 label'],
    ['参数用了保留的名字', OPT_OUT, 'quote: {type: string', 'call: {type: string', '8  params.call  call 是保留的名字，换一个'],
    ['谈话的种类也是保留的名字', OPT_OUT, 'quote: {type: string', 'kind: {type: string', '8  params.kind  kind 是保留的名字，换一个'],
    ['三样需要也是保留的名字', OPT_OUT, 'quote: {type: string', 'needs: {type: string', '8  params.needs  needs 是保留的名字，换一个'],
    ['哪一种谈话写了别的', CONTACT, 'kind: outreach', 'kind: visit', '6  kind  无效选项：期望以下之一 "outreach"|"inquiry"'],
    ['需要填错了列', INQUIRY, '$needs.amount', '$needs.needed_in', '18  effects[0].set.inquiryAmount  $needs.needed_in 和 inquiryAmount（咨询的金额）不是同一种值'],
    ['波动填进了答复', INQUIRY, 'inquiryAnswer: $answer', 'inquiryAnswer: $needs.fluctuation',
      '22  effects[0].set.inquiryAnswer  $needs.fluctuation 和 inquiryAnswer（咨询的答复）不是同一种值', '22  effects[0].set.inquiryAnswer  inquiryAnswer（咨询的答复）是必填的，参数 $needs.fluctuation 却可以不填'],
    ['产品填进了客户', INQUIRY, 'inquiryAbout: $product', 'inquiryAbout: $customer', '21  effects[0].set.inquiryAbout  $customer 和 inquiryAbout（看中的产品）不是同一种值'],
    ['只有页面能填的取值枚举里没有', INQUIRY, 'page_only: [callback]', 'page_only: [recall]', '11  params.answer.page_only[0]  没有 recall 这个取值，可以写 callback、thinking、wanted'],
    ['助手一个都不能填', INQUIRY, 'page_only: [callback]', 'page_only: [callback, thinking, wanted]', '11  params.answer.page_only  助手没有可以填的了'],
    ['不是选项的不能只给页面', INQUIRY, '{type: Product, label: 产品, optional: true}', '{type: Product, label: 产品, optional: true, page_only: [a]}', '10  params.product.page_only  只有取值固定的参数能去掉几个取值'],
    ['核对能不能卖的不是产品', INQUIRY, 'can_buy: $product', 'can_buy: $answer', '13  requires[0].can_buy  $answer 不是产品参数'],
    ['什么时候核对，参数没有', INQUIRY, 'when: {answer: wanted}', 'when: {outcome: wanted}', '13  requires[0].when.outcome  没有取值固定的参数 outcome'],
    ['什么时候核对，取值没有', INQUIRY, 'when: {answer: wanted}', 'when: {answer: bought}', '13  requires[0].when.answer  没有 bought 这个取值，可以写 callback、thinking、wanted'],
    ['经办写了别的', OPT_OUT, 'by: 客户经理', 'by: 柜员', '4  by  无效选项：期望以下之一 "客户经理"|"坐席"'],
    ['日期参数没有写名字', OPT_OUT, '{type: string, label: 客户原话}', '{type: date}', '8  params.quote  日期参数在本体里没有名字，要写 label'],
    ['去掉的取值枚举里没有', FEEDBACK, 'except: [callback]', 'except: [recall]', '9  params.outcome.except[0]  没有 recall 这个取值，可以写 accepted、callback、declined、not_mentioned'],
    ['取值全去掉了', FEEDBACK, 'except: [callback]', 'except: [callback, accepted, declined, not_mentioned]', '9  params.outcome.except  取值都去掉了，没有可以填的'],
    ['不是选项的不能去掉取值', FEEDBACK, '{type: note, optional: true}', '{type: note, optional: true, except: [a]}', '11  params.note.except  只有取值固定的参数能去掉几个取值'],
    ['when 引用的参数没有', SCHEDULE, 'when: $campaign', 'when: $product',
      '23  effects[1].when  没有参数 product',
      '27  effects[1].set.aboutCampaign  aboutCampaign（反馈的活动）是必填的，参数 $campaign 却可以不填',
      '31  effects[1].set.ruleId  ruleId（口径编号）是必填的，参数 $campaign.rule 却可以不填',
      '32  effects[1].set.ruleVersion  ruleVersion（口径版本）是必填的，参数 $campaign.version 却可以不填'],
    ['when 引用的参数必填，不会不写', SCHEDULE, 'when: $campaign', 'when: $reason',
      '23  effects[1].when  参数 $reason 总是要填的，不用写 when',
      '27  effects[1].set.aboutCampaign  aboutCampaign（反馈的活动）是必填的，参数 $campaign 却可以不填',
      '31  effects[1].set.ruleId  ruleId（口径编号）是必填的，参数 $campaign.rule 却可以不填',
      '32  effects[1].set.ruleVersion  ruleVersion（口径版本）是必填的，参数 $campaign.version 却可以不填'],
    ['when 只能写参数', SCHEDULE, 'when: $campaign', 'when: campaign', '23  effects[1].when  要写成 $<参数名>'],
    ['日期填进了时间', SCHEDULE, 'appointmentTime: $time', 'appointmentTime: $date', '17  effects[0].set.appointmentTime  $date 和 appointmentTime（约定时间）不是同一种值'],
    ['要写谈话种类的不能留空', SCHEDULE, '      appointmentKind: $kind\n', '', '15  effects[0].set  缺 appointmentKind（从哪种情况约的），它是必填的'],
    ['谈话种类填进了别的枚举', SCHEDULE, 'outcome: callback', 'outcome: $kind', '28  effects[1].set.outcome  $kind 和 outcome（客户的答复）不是同一种值'],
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
