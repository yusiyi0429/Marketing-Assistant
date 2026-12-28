// 起草评测的打分。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { score, summarize } from '../../evals/draft-score.ts';
import type { Draft } from '../../src/agents/draft-check.ts';
import type { Attempt, DraftRun } from '../../src/agents/draft.ts';
import { PROMPTS_DIR } from '../../src/config.ts';
import type { Preview } from '../../src/engine/preview.ts';
import { readSemantics, readTree } from '../fixtures.ts';

const reference = readSemantics().campaigns.find((c) => c.name === 'PensionWeek')!;
const doc = { path: 'campaign_docs/pension_week.md', text: readTree('campaign_docs')['campaign_docs/pension_week.md']! };
const draft = (change: (d: Draft) => void = () => {}): Draft => {
  const d = JSON.parse(readFileSync(join(PROMPTS_DIR, 'draft/pension_week.json'), 'utf8')) as Draft;
  change(d);
  return d;
};
const attempt = (d: Draft | null, problems: string[] = []): Attempt => ({
  draft: d, problems, checked: null, content: '', ms: 1000,
  usage: { cacheHitTokens: 0, cacheMissTokens: 0, outputTokens: 0, reasoningTokens: 0, costUsd: 0.001 },
});
const run = (...attempts: Attempt[]): DraftRun => ({ doc, model: 'm', status: 'ready', attempts });
const preview = (added: number, removed: number) => ({ change: { added, removed } }) as Preview;

test('全对的一份', () => {
  const s = score(run(attempt(draft())), preview(0, 0), reference);
  expect(s).toMatchObject({ firstPass: true, passed: true, population: { added: 0, removed: 0 }, quotes: { total: 5, found: 5 }, wrongFacts: [], benefitCovered: true });
  expect(Object.values(summarize([s])).every(([hit, total]) => hit === total)).toBe(true);
});

test('引文按第一次的输出算，事实按最后一次的算，费用和耗时是合计', () => {
  const first = draft((d) => { d.campaign.quotes.benefit = '改过的原句'; d.campaign.minRiskLevel = 3; });
  const last = draft((d) => { d.campaign.benefit = `${d.campaign.benefit}。咨询由网点理财经理提供`; });
  const s = score(run(attempt(first, ['一处问题']), attempt(last)), preview(2, 1), reference);
  expect(s).toMatchObject({
    firstPass: false, passed: true, population: { added: 2, removed: 1 }, quotes: { total: 5, found: 4 }, benefitCovered: true, costUsd: 0.002, ms: 2000,
    wrongFacts: [{ fact: 'benefit', draft: last.campaign.benefit, reference: reference.benefit }],
  });
  expect(summarize([s])).toMatchObject({ 一次通过检查: [0, 1], 重试后通过检查: [1, 1], 人群和参考相同: [0, 1], '引文逐字命中（第一次输出）': [4, 5], '活动事实 benefit': [0, 1] });
});

test('有一次不知道单价，合计的费用就不知道', () => {
  const unknown = attempt(draft());
  unknown.usage.costUsd = null;
  expect(score(run(attempt(draft()), unknown), preview(0, 0), reference).costUsd).toBe(null);
});

test('没有解析出草稿的，人群和事实都算错', () => {
  const s = score(run(attempt(null, ['返回的内容是空白'])), null, reference);
  expect(s).toMatchObject({ passed: false, population: null, quotes: { total: 0, found: 0 }, benefitCovered: false });
  expect(s.wrongFacts).toHaveLength(7);
  expect(summarize([s])).toMatchObject({ 人群和参考相同: [0, 1], '活动事实 class': [0, 1] });
});
