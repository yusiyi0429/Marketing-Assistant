// 给模型的工具：六个查询，四个能提议的动作。都没有客户号，多写的也不收。
import { expect, test } from 'vitest';
import { compileActions } from '../../src/actions/compile.ts';
import { schemaOf } from '../../src/actions/submit.ts';
import { DECLINE_REASONS, FLUCTUATIONS, INQUIRY_ANSWERS, OUTCOMES } from '../../src/api.ts';
import { definitionsFor } from '../../src/tools/tools.ts';
import { choicesIn, readSemantics, readTree } from '../fixtures.ts';

const semantics = readSemantics();
const campaigns = semantics.campaigns.map((c) => c.name);
const actions = compileActions(readTree('actions'), semantics);
const choices = choicesIn(semantics);
const definitions = definitionsFor(choices, actions);

test('都没有客户号这个参数，也不收没有定义的参数。登记联系由页面提交，助手看不到', () => {
  expect(definitions.map((d) => d.function.name)).toEqual(['find_products', 'compare_products', 'recommend', 'explain', 'why_not', 'campaign_detail', 'log_feedback', 'log_inquiry', 'opt_out', 'schedule_contact']);
  for (const { function: f } of definitions) {
    expect(f.parameters, f.name).toMatchObject({ type: 'object', additionalProperties: false });
    expect(Object.keys(f.parameters!.properties as object).join(), f.name).not.toMatch(/customer|client|user|id/i);
  }
});

test('活动名是枚举，取自正在运行的发布', () => {
  const { campaign } = definitions.find((d) => d.function.name === 'explain')!.function.parameters!.properties as { campaign: { enum: string[] } };
  expect(campaign.enum).toEqual(campaigns);
});

test('动作的参数从定义来：取值、中文名、哪些必填；说明里写着只是提议', () => {
  const { description, parameters } = definitions.find((d) => d.function.name === 'log_feedback')!.function;
  expect(description).toBe('记下这位客户对某个活动的答复。只在客户经理明确说了结果时用。改了主意就再记一次，以最后一次为准。客户说好以后再联系的不用这个，约下次联系。这是提议，客户经理确认后才写下');
  expect(parameters).toMatchObject({
    required: ['campaign', 'outcome'],
    properties: {
      campaign: { enum: campaigns },
      outcome: { enum: ['accepted', 'declined', 'not_mentioned'], description: 'accepted 采纳，客户有意向；declined 婉拒；not_mentioned 未提及，这次没有提到' },
      decline_reason: { enum: ['elsewhere', 'low_return', 'not_needed', 'other', 'risk_worry', 'term_mismatch'] },
      note: { type: 'string', maxLength: 500, description: '备注，客户经理补充的说明' },
    },
  });
});

test('必填的文字不能是空白，可以不填的可以', () => {
  const schema = (name: string) => schemaOf(actions.find((a) => a.action === name)!, choices);
  expect(schema('opt_out').safeParse({ quote: ' ' }).error?.issues[0]?.message).toBe('要写客户原话');
  expect(schema('log_feedback').safeParse({ campaign: campaigns[0], outcome: 'accepted', note: '' }).success).toBe(true);
});

test('日期、时间、是否：写法不对的拦下，页面和助手说得出怎么写', () => {
  const booking = schemaOf(actions.find((a) => a.action === 'schedule_contact')!, choices);
  const filled = (more: object) => { const r = booking.safeParse({ date: '+12', reason: '看说明书', ...more }); return r.success ? r.data : r.error.issues[0]!.message; };
  expect(filled({ time: '09:30', campaign: campaigns[0] })).toEqual({ date: '+12', reason: '看说明书', time: '09:30', campaign: campaigns[0] });
  expect([filled({ date: '2027-01-10' }), filled({ date: '+0' })]).toEqual([expect.objectContaining({ date: '2027-01-10' }), expect.objectContaining({ date: '+0' })]);
  expect(['下周一', '2027-1-10', '-3', '+1000', ''].map((date) => filled({ date }))).toEqual(Array(5).fill('日期要写成 YYYY-MM-DD，或者 +天数'));
  expect(['9点', '25:00', '09:30:00'].map((time) => filled({ time }))).toEqual(Array(3).fill('时间要写成 HH:MM，24 小时制'));
  const contact = schemaOf(actions.find((a) => a.action === 'log_contact')!, choices);
  expect([{ connected: true }, { connected: false }, {}, { connected: '是' }].map((p) => contact.safeParse(p).success)).toEqual([true, true, false, false]);
  expect(definitions.find((d) => d.function.name === 'schedule_contact')!.function.parameters).toMatchObject({
    required: ['date', 'reason'],
    properties: { date: { description: '约定日期，写成 YYYY-MM-DD。说的是几天后的写 +天数，日期由程序从今天往后数' }, time: { description: '约定时间，写成 HH:MM，24 小时制' }, reason: { maxLength: 500 } },
  });
});

test('记咨询：产品是枚举，三样需要不用填。约时间页面能填，助手不能', () => {
  const { description, parameters } = definitions.find((d) => d.function.name === 'log_inquiry')!.function;
  expect(description).toContain('约下次联系');
  expect(parameters).toMatchObject({ required: ['answer'], properties: { product: { enum: choices.products }, answer: { enum: ['thinking', 'wanted'], description: 'thinking 再想想；wanted 想买' } } });
  expect(Object.keys(parameters!.properties as object)).toEqual(['product', 'answer']);
  const inquiry = actions.find((a) => a.action === 'log_inquiry')!;
  expect([true, false].map((forAssistant) => schemaOf(inquiry, choices, forAssistant).safeParse({ answer: 'callback' }).success)).toEqual([false, true]);
});

test('页面上四个答复、六种婉拒原因、三种波动、三种咨询答复的名字和本体相同', () => {
  const values = (property: string) => Object.fromEntries(semantics.vocabulary.enumValues.filter((e) => e.property === property).map((e) => [e.code, e.label]));
  expect(OUTCOMES).toEqual(values('outcome'));
  expect(DECLINE_REASONS).toEqual(values('declineReason'));
  expect(FLUCTUATIONS).toEqual(values('fluctuation'));
  expect(INQUIRY_ANSWERS).toEqual(values('inquiryAnswer'));
});

test('找产品的四样都可以不填；比产品要两到三款，名字取自产品目录，没有信用卡', () => {
  const of = (name: string) => definitions.find((d) => d.function.name === name)!.function.parameters as { properties: Record<string, object>; required?: string[] };
  expect(Object.keys(of('find_products').properties)).toEqual(['amount', 'available_in', 'needed_in', 'fluctuation']);
  expect(of('find_products').required ?? []).toEqual([]);
  expect(of('compare_products')).toMatchObject({ required: ['products'], properties: { products: { minItems: 2, maxItems: 3, items: { enum: choicesIn(semantics).products } } } });
  expect(JSON.stringify(of('compare_products'))).not.toContain('信用卡');
});
