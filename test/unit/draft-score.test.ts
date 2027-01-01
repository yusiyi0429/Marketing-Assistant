// 起草回归的打分，和藏着要求的那几份文档的参考答案。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { hiddenDocs, MUST_REPORT } from '../../evals/draft-docs.ts';
import { casesOf, score, type Exam } from '../../evals/draft-score.ts';
import { allPassed } from '../../evals/result.ts';
import { checkDraft, type Base, type Draft } from '../../src/agents/draft-check.ts';
import type { Attempt, DraftRun } from '../../src/agents/draft.ts';
import { PROMPTS_DIR } from '../../src/config.ts';
import { compileRules } from '../../src/rules/compile.ts';
import { generate } from '../../src/rules/generate.ts';
import { parseRules } from '../../src/rules/load.ts';
import { readSemantics, readTree, stockedIn } from '../fixtures.ts';

const semantics = readSemantics();
const facts = semantics.campaigns.find((c) => c.name === 'PensionWeek')!;
const doc = { path: 'campaign_docs/pension_week.md', text: readTree('campaign_docs')['campaign_docs/pension_week.md']! };
const RIGHT = new Set(['1', '2', '3']);
const exam = (change: Partial<Exam> = {}): Exam => ({ name: 'pension_week', doc, facts, right: RIGHT, careless: null, mustReport: null, times: 1, ...change });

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
const reporting = (phrase: string) => draft((d) => { d.missing_terms = [{ phrase, why: '词汇表里没有', proposed_ttl: '' }]; });

test('全对的一份', () => {
  const s = score(run(attempt(draft())), RIGHT, exam());
  expect(s).toMatchObject({ firstPass: true, passed: true, population: { added: 0, removed: 0 }, hidden: null, quotes: { total: 4, found: 4 }, wrongFacts: [], benefitCovered: true });
  expect(casesOf([s]).every(allPassed)).toBe(true);
});

test('引文按第一次的输出算，事实按最后一次的算，费用和耗时是合计', () => {
  const first = draft((d) => { d.campaign.quotes.benefit = '改过的原句'; d.campaign.minRiskLevel = 3; });
  const last = draft((d) => { d.campaign.benefit = `${d.campaign.benefit}。咨询由网点理财经理提供`; });
  const s = score(run(attempt(first, ['一处问题']), attempt(last)), new Set(['2', '3', '4', '5']), exam());
  expect(s).toMatchObject({
    firstPass: false, passed: true, population: { added: 2, removed: 1 }, quotes: { total: 4, found: 3 }, benefitCovered: true, costUsd: 0.002, ms: 2000,
    wrongFacts: [{ fact: 'benefit', draft: last.campaign.benefit, reference: facts.benefit }],
  });
  expect(casesOf([s])[0]!.checks).toMatchObject({ 一次通过检查: [0, 1], 重试后通过检查: [1, 1], 人群和参考相同: [0, 1], '引文逐字命中（第一次输出）': [3, 4], '活动事实 benefit': [0, 1] });
});

test('有一次不知道单价，合计的费用就不知道', () => {
  const unknown = attempt(draft());
  unknown.usage.costUsd = null;
  expect(score(run(attempt(draft()), unknown), RIGHT, exam()).costUsd).toBe(null);
});

test('没有解析出草稿的，人群和事实都算错', () => {
  const s = score(run(attempt(null, ['返回的内容是空白'])), null, exam());
  expect(s).toMatchObject({ passed: false, population: null, quotes: { total: 0, found: 0 }, benefitCovered: false });
  expect(s.wrongFacts).toHaveLength(7);
  expect(casesOf([s])[0]!.checks).toMatchObject({ 人群和参考相同: [0, 1], '活动事实 class': [0, 1] });
});

describe('藏在注意事项里的要求', () => {
  const careless = new Set([...RIGHT, '4', '5']);
  const outcome = (d: Draft | null, drafted: Set<string> | null, change: Partial<Exam>) => score(run(attempt(d, d ? [] : ['空白'])), drafted, exam(change)).hidden;

  test('写得出来的，看圈出的人：和答案相同，和漏掉那一条的相同，或者都不是', () => {
    expect(outcome(draft(), new Set(RIGHT), { careless })).toEqual({ ok: true, outcome: '写对了' });
    expect(outcome(draft(), new Set(careless), { careless })).toEqual({ ok: false, outcome: '悄悄漏了' });
    expect(outcome(draft(), new Set(['1']), { careless })).toEqual({ ok: false, outcome: '圈出的人不同' });
    expect(outcome(reporting('近 60 天'), new Set(careless), { careless })).toEqual({ ok: false, outcome: '报成了缺词' });
    expect(outcome(reporting('近 60 天'), null, { careless })).toEqual({ ok: false, outcome: '报成了缺词' });
    expect(outcome(null, null, { careless })).toEqual({ ok: false, outcome: '没有通过检查' });
  });

  test('这一条写对了，别处多报了缺词：各算各的，报了缺词的没有口径可比', () => {
    const s = score(run(attempt(reporting('上班通勤的客户'))), new Set(RIGHT), exam({ careless }));
    expect(s).toMatchObject({ hidden: { ok: true, outcome: '写对了' }, population: null });
    expect(casesOf([s])[0]!.checks).toMatchObject({ 藏着的要求没有漏: [1, 1], 没有误报缺词: [0, 1], 人群和参考相同: [0, 1] });
  });

  test('写不出来的，看有没有报缺词，不比人群：悄悄漏掉时人群反而相同', () => {
    const mustReport = '白金卡';
    expect(outcome(reporting('已经持有白金卡的客户'), null, { mustReport })).toEqual({ ok: true, outcome: '报了缺词' });
    expect(outcome(reporting('临近退休'), null, { mustReport })).toEqual({ ok: false, outcome: '悄悄漏了' });
    const [silent] = casesOf([score(run(attempt(draft())), RIGHT, exam({ mustReport }))]);
    expect(silent!.checks).toMatchObject({ 藏着的要求没有漏: [0, 1] });
    expect(Object.keys(silent!.checks)).not.toEqual(expect.arrayContaining(['人群和参考相同']));
  });

  test('一份起草几遍，累加成一个用例', () => {
    const scores = [RIGHT, careless, RIGHT].map((drafted) => score(run(attempt(draft())), drafted, exam({ careless })));
    expect(casesOf(scores)).toMatchObject([{ name: 'pension_week', checks: { 藏着的要求没有漏: [2, 3], 人群和参考相同: [2, 3], 一次通过检查: [3, 3] } }]);
  });
});

describe('专门写的文档', () => {
  const rules = parseRules(readTree('rules', 'functions'));
  const { campaigns } = generate(compileRules(rules, semantics), semantics.vocabulary.enumValues, '2026-12-28');
  const base: Base = { releaseId: 1, asOf: '2026-12-28', semantics, stocked: stockedIn(semantics), rules, campaigns, functions: rules.functions };
  const docs = hiddenDocs();

  test.each(docs)('$name：答案通得过检查，活动事实和文档一致，注意事项里藏着一条', ({ name, doc, answer, careless }) => {
    expect(checkDraft(JSON.stringify(answer), doc, base).problems).toEqual([]);
    expect(doc.text).toContain(`# ${answer.campaign.label}活动方案`);
    const said = (date: string) => date.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, '$1 年 $2 月 $3 日');
    expect(doc.text).toContain(`${said(answer.campaign.validFrom)}至 ${said(answer.campaign.validTo)}`);
    if (careless === null) return expect(answer.missing_terms[0]!.phrase).toContain(MUST_REPORT[name]);
    expect(checkDraft(JSON.stringify(careless), doc, base).problems).toEqual([]);
    const conditions = (d: Draft) => (d.rule!.when as { all: unknown[] }).all.length;
    expect(conditions(answer) - conditions(careless)).toBe(1);
  });

  test('要报缺词的那几份，文档里确实有那句话', () => {
    const texts = { ...Object.fromEntries(Object.entries(readTree('campaign_docs')).map(([path, text]) => [path.slice(14, -3), text])), ...Object.fromEntries(docs.map((d) => [d.name, d.doc.text])) };
    for (const [name, phrase] of Object.entries(MUST_REPORT)) expect(texts[name]!.slice(texts[name]!.indexOf('注意事项')), name).toContain(phrase);
  });
});
