// 给模型的工具：四个查询，两个能提议的动作。都没有客户号，多写的也不收。
import { expect, test } from 'vitest';
import { compileActions } from '../../src/actions/compile.ts';
import { schemaOf } from '../../src/actions/submit.ts';
import { OUTCOMES } from '../../src/api.ts';
import { definitionsFor } from '../../src/tools/tools.ts';
import { readSemantics, readTree } from '../fixtures.ts';

const semantics = readSemantics();
const campaigns = semantics.campaigns.map((c) => c.name);
const actions = compileActions(readTree('actions'), semantics);
const definitions = definitionsFor(campaigns, actions);

test('都没有客户号这个参数，也不收没有定义的参数。登记触达由页面提交，助手看不到', () => {
  expect(definitions.map((d) => d.function.name)).toEqual(['recommend', 'explain', 'why_not', 'campaign_detail', 'log_feedback', 'opt_out']);
  for (const { function: f } of definitions) {
    expect(f.parameters, f.name).toMatchObject({ type: 'object', additionalProperties: false });
    expect(Object.keys(f.parameters!.properties as object).join(), f.name).not.toMatch(/customer|client|user|id/i);
  }
});

test('活动名是枚举，取自正在运行的发布', () => {
  const { campaign } = definitions[1]!.function.parameters!.properties as { campaign: { enum: string[] } };
  expect(campaign.enum).toEqual(campaigns);
});

test('动作的参数从定义来：取值、中文名、哪些必填；说明里写着只是提议', () => {
  const { description, parameters } = definitions.find((d) => d.function.name === 'log_feedback')!.function;
  expect(description).toBe('记下这位客户对某个活动的答复。只在坐席明确说了结果时用。改了主意就再记一次，以最后一次为准。这是提议，坐席确认后才写下');
  expect(parameters).toMatchObject({
    required: ['campaign', 'outcome'],
    properties: {
      campaign: { enum: campaigns },
      outcome: { enum: ['accepted', 'callback', 'declined', 'not_mentioned'], description: 'accepted 采纳，客户有意向；callback 回拨，客户要求以后再联系；declined 婉拒；not_mentioned 未提及，这次没有提到' },
      note: { type: 'string', maxLength: 500, description: '备注，坐席补充的说明' },
    },
  });
});

test('必填的文字不能是空白，可以不填的可以', () => {
  const schema = (name: string) => schemaOf(actions.find((a) => a.action === name)!, campaigns);
  expect(schema('opt_out').safeParse({ quote: ' ' }).error?.issues[0]?.message).toBe('要写客户原话');
  expect(schema('log_feedback').safeParse({ campaign: campaigns[0], outcome: 'accepted', note: '' }).success).toBe(true);
});

test('页面上四个答复的名字和本体相同', () => {
  expect(OUTCOMES).toEqual(Object.fromEntries(semantics.vocabulary.enumValues.filter((e) => e.property === 'outcome').map((e) => [e.code, e.label])));
});
