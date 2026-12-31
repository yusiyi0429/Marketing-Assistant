// 起草流水线走一遍：模型是假的，词汇表、预览和样本都来自正在运行的发布。只读，草稿写到 build/ 下的临时目录。
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client } from 'pg';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { ActivityDoc, Base, Draft } from '../../src/agents/draft-check.ts';
import { draftRule, loadBase, review } from '../../src/agents/draft.ts';
import { BUILD_DIR, PROMPTS_DIR, ROOT } from '../../src/config.ts';
import { connect } from '../../src/db/client.ts';
import { previewDraft } from '../../src/engine/preview.ts';
import { changedFiles } from '../../src/engine/release.ts';
import { recordCall, spentToday, summarizeCalls } from '../../src/llm/calls.ts';
import { scripted } from '../../src/llm/scripted.ts';
import { contactableSql } from '../oracle.ts';

const directory = join(BUILD_DIR, 'test-drafts');
const output = { drafts: join(directory, 'pension_week'), report: join(directory, 'pension_week.md') };
const doc: ActivityDoc = { path: 'campaign_docs/pension_week.md', text: readFileSync(join(ROOT, 'campaign_docs/pension_week.md'), 'utf8') };
let client: Client;
let base: Base;
beforeAll(async () => {
  client = await connect();
  base = await loadBase(client);
});
afterAll(async () => {
  await client.end();
  rmSync(directory, { recursive: true, force: true });
});

function withAge(age: number, change: (draft: Draft) => void = () => {}): string {
  const draft = JSON.parse(readFileSync(join(PROMPTS_DIR, 'draft/pension_week.json'), 'utf8')) as Draft;
  Object.assign((draft.rule!.when as { all: object[] }).all[0]!, { value: age });
  change(draft);
  return JSON.stringify(draft);
}
const count = async (where: string) =>
  (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM customer c WHERE ${where}`, [base.asOf])).rows[0]!.n;

test('改过门槛的草稿：命中、多出、少掉、重叠都和手写 SQL 相同', async () => {
  const run = await draftRule(scripted([withAge(50)]).llm, 'm', doc, base);
  const preview = (await review(client, run, base, output))!;

  const [before, after] = [contactableSql('PensionWeek'), contactableSql('PensionWeek').replace('>= 55', '>= 50')];
  expect(after).not.toBe(before);
  const [hits, added, removed] = [await count(after), await count(`(${after}) AND NOT coalesce((${before}), false)`), await count(`(${before}) AND NOT coalesce((${after}), false)`)];
  expect(added).toBeGreaterThan(0);
  expect(preview).toMatchObject({ hits, change: { version: 1, before: await count(before), added, removed } });
  expect(preview.change!.addedExamples).toHaveLength(3);
  for (const example of preview.change!.addedExamples) expect(example).toMatch(/^年龄不低于 55 周岁（实际：5[0-4] 周岁）$/);
  for (const other of ['TimeDepositRenewal', 'WealthCheckup']) {
    expect(preview.overlaps.find((o) => o.campaign === other), other)
      .toMatchObject({ customers: await count(contactableSql(other)), shared: await count(`(${after}) AND (${contactableSql(other)})`) });
  }

  expect(preview.samples).toHaveLength(10);
  expect(preview.samples.flat().every((c) => c.status === 'met')).toBe(true);
  expect(readdirSync(output.drafts).sort()).toEqual(['PensionWeek.evidence.rq', 'PensionWeek.list.rq', 'PensionWeek.match.rq', 'PensionWeek.suitable.rq', 'attempts.json', 'campaign.ttl', 'pension_week.yaml']);
  expect(readFileSync(output.report, 'utf8')).toContain('| 年满 55 周岁 | 年龄不低于 50 周岁 |');
});

test('没通过检查的、有缺词的，不留下口径文件；rules/ 和 ontology/ 始终没有动过', async () => {
  const bad = withAge(55, (d) => { d.campaign.class = 'NoSuchCampaign'; });
  const failed = await draftRule(scripted([bad, bad, bad]).llm, 'm', doc, base);
  expect(await review(client, failed, base, output)).toBe(null);
  expect(readdirSync(output.drafts)).toEqual(['attempts.json']);
  expect(readFileSync(output.report, 'utf8')).toContain('需人工处理');

  const missing = await draftRule(scripted([withAge(55, (d) => { d.missing_terms = [{ phrase: '家庭总资产', why: '没有这个词', proposed_ttl: '…' }]; })]).llm, 'm', doc, base);
  expect(await review(client, missing, base, output)).toBe(null);
  expect(readdirSync(output.drafts)).toEqual(['attempts.json']);

  expect(await changedFiles(client)).toEqual([]);
});

test.each([
  ['圈到了不满足的人', 200, 'WHERE { ?c a :Customer . }'],
  ['漏掉了满足的人', 0, 'WHERE { ?c a :Customer . FILTER(false) }'],
])('圈人的查询%s，预览拒绝给数', async (_, age, where) => {
  const onlyAge = withAge(age, (d) => { (d.rule!.when as { all: object[] }).all.length = 1; });
  const { attempts: [attempt] } = await draftRule(scripted([onlyAge]).llm, 'm', doc, base);
  const { manifest, files } = attempt!.checked!;
  mkdirSync(output.drafts, { recursive: true });
  const tampered = { ...files, 'PensionWeek.match.rq': files['PensionWeek.match.rq']!.replace(/WHERE .*/s, where) };
  for (const [name, text] of Object.entries(tampered)) writeFileSync(join(output.drafts, name), text);
  await expect(previewDraft(client, manifest, output.drafts, base)).rejects.toThrow('对不上');
});

test('起草期间切换过发布，预览拒绝给数', async () => {
  const { attempts: [attempt] } = await draftRule(scripted([withAge(55)]).llm, 'm', doc, base);
  await expect(previewDraft(client, attempt!.checked!.manifest, output.drafts, { releaseId: base.releaseId + 1, asOf: base.asOf })).rejects.toThrow('起草期间切换了发布');
});

test('今天花了多少：从东八区的零点算起，失败的、不知道单价的不算', async () => {
  const usage = { cacheHitTokens: 1, cacheMissTokens: 1, outputTokens: 1, reasoningTokens: 0, costUsd: 0.25 };
  const { rows: [day] } = await client.query<{ midnight: Date }>("SELECT date_trunc('day', now(), 'Asia/Taipei') AS midnight");
  const call = { purpose: 'test', model: 'a', startedAt: day!.midnight, ms: 1, fingerprint: null, usage, error: null };
  await client.query('BEGIN');
  try {
    const before = await spentToday(client);
    const record = recordCall(client);
    await record(call);
    await record({ ...call, startedAt: new Date(day!.midnight.getTime() - 1) });
    await record({ ...call, usage: null, error: '500' });
    await record({ ...call, usage: { ...usage, costUsd: null } });
    expect(await spentToday(client) - before).toBeCloseTo(0.25, 9);
  } finally {
    await client.query('ROLLBACK');
  }
});

test('调用记录按用途和模型汇总，有一次不知道单价，费用就不知道', async () => {
  const usage = { cacheHitTokens: 10, cacheMissTokens: 20, outputTokens: 30, reasoningTokens: 5, costUsd: 0.25 };
  const call = { purpose: 'test', model: 'a', startedAt: new Date(), ms: 100, fingerprint: null, usage, error: null };
  await client.query('BEGIN');
  try {
    const record = recordCall(client);
    await record(call);
    await record({ ...call, ms: 300 });
    await record({ ...call, ms: 9000, usage: null, error: '402 APIError' });
    await record({ ...call, model: 'b', usage: { ...usage, costUsd: null } });
    expect((await summarizeCalls(client)).filter((s) => s.purpose === 'test')).toEqual([
      { purpose: 'test', model: 'a', calls: 3, failed: 1, cacheHitTokens: 20, cacheMissTokens: 40, outputTokens: 60, reasoningTokens: 10, costUsd: 0.5, medianMs: 300, p95Ms: 9000 },
      { purpose: 'test', model: 'b', calls: 1, failed: 0, cacheHitTokens: 10, cacheMissTokens: 20, outputTokens: 30, reasoningTokens: 5, costUsd: null, medianMs: 100, p95Ms: 100 },
    ]);
  } finally {
    await client.query('ROLLBACK'); // 不留在正式的记录里
  }
});
