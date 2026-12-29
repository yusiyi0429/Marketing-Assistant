// 五个工具的参数：没有客户号，多写的也不收。
import { expect, test } from 'vitest';
import { definitionsFor } from '../../src/tools/tools.ts';
import { readSemantics } from '../fixtures.ts';

const campaigns = readSemantics().campaigns.map((c) => c.name);
const definitions = definitionsFor(campaigns);

test('五个工具，都没有客户号这个参数，也不收没有定义的参数', () => {
  expect(definitions.map((d) => d.function.name)).toEqual(['recommend', 'explain', 'why_not', 'campaign_detail', 'log_feedback']);
  for (const { function: f } of definitions) {
    expect(f.parameters, f.name).toMatchObject({ type: 'object', additionalProperties: false });
    expect(Object.keys(f.parameters!.properties as object).join(), f.name).not.toMatch(/customer|client|user|id/i);
  }
});

test('活动名是枚举，取自正在运行的发布', () => {
  const { campaign } = definitions[1]!.function.parameters!.properties as { campaign: { enum: string[] } };
  expect(campaign.enum).toEqual(campaigns);
});
