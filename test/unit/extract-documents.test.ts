// 从活动文档抽候选：模型用按脚本应答的假实现，不联网。看程序怎么核对、怎么和手写的本体比、上限管不管用。
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { reportOf } from '../../evals/extract-report.ts';
import { merge, scoreDocuments, scoreNames } from '../../evals/extract-score.ts';
import type { Judged, TableCandidate } from '../../src/extract/candidate.ts';
import { describeTables, extractDocuments, proposeNames, readDocuments, readNames, type DocumentRun } from '../../src/extract/documents.ts';
import type { Llm } from '../../src/llm/client.ts';
import { limited } from '../../src/llm/limit.ts';
import { scripted } from '../../src/llm/scripted.ts';
import { readSemantics, readTree } from '../fixtures.ts';

const semantics = readSemantics();
const doc = { path: 'campaign_docs/x.md', text: '# 金卡节活动方案\n\n本活动属于信用卡类活动。名额 100 个。\n\n整存整取、零存整取都算定期存款。持有白金卡\n的客户不参加。登记过免打扰的不联系。\n' };
const other = { path: 'campaign_docs/y.md', text: '# 存钱月活动方案\n\n名额 50 个。营销免打扰，财富客户，渠道。每档返现 5 元。\n' };
const docs = [doc, other];

const at = (table: string, column: string | null, more: object, ontology: string | null) => ({
  id: `${table}.${column}`, name: 'x', source: 'tables', table, ...(column && { column }), data: { count: 7654321, unit: '行' },
  definition: '', rules: { status: 'usable' }, ontology: ontology && { name: ontology, label: '', differences: [] }, ...more,
}) as unknown as Judged<TableCandidate>;
const tables = [
  at('customer', null, { kind: 'class' }, 'Customer'), at('product', null, { kind: 'class' }, 'Product'),
  at('customer', 'marketing_opt_out', { kind: 'property', type: 'xsd:boolean', values: null }, 'marketingOptOut'),
  at('product', 'product_class', { kind: 'subclass', code: 'CreditCard' }, 'CreditCard'),
  at('contact', null, { kind: 'class' }, 'Contact'), at('contact', 'channel', { kind: 'property', type: 'xsd:string', values: { listed: [{ code: 'secret_code', rows: 3 }] } }, 'channel'),
  at('contact', 'customer_id', { kind: 'relation' }, 'contactOf'), at('product', 'product_name', { kind: 'property', type: 'xsd:string', values: null }, null),
];

/** 原句：不写是第几份的，就是第 1 份。 */
type Quotes = (string | [number, string])[];
const quoted = (quotes: Quotes) => quotes.map((q) => (typeof q === 'string' ? { doc: 1, quote: q } : { doc: q[0], quote: q[1] }));
const cls = (label: string, parent: string | null, ...quotes: Quotes) => ({ kind: 'class' as const, label, name: 'X', parent, definition: '说明', quotes: quoted(quotes) });
const property = (label: string, of: string, ...quotes: Quotes) => ({ kind: 'property' as const, label, name: 'x', of, type: 'text' as const, definition: '说明', quotes: quoted(quotes) });
const synonym = (phrase: string, of: string, ...quotes: Quotes) => ({ kind: 'synonym' as const, phrase, of, quotes: quoted(quotes) });
const say = (...candidates: object[]) => JSON.stringify({ candidates });
const card = cls('信用卡类活动', null, '本活动属于信用卡类活动');

describe('问模型', () => {
  test('提示词里只有表名、列名、类型，没有手写本体的说法，也没有数据里的取值', async () => {
    const { llm, requests } = scripted([say(card), '{"tables":{},"columns":{}}']);
    await extractDocuments(llm, 'm', docs, tables);
    await proposeNames(llm, 'm', tables);
    const [system, user] = requests[0]!.messages.map((m) => m.content as string);
    // 全部文档一次给，只写第几份：文件名是英文的，会把答案带出来
    expect(user).toBe(`===== 第 1 份 =====\n${doc.text}\n===== 第 2 份 =====\n${other.text}`);
    expect(system).toContain('- `contact`：`contact.channel` string，`contact.customer_id` 外键');
    const asked = `${system}\n${JSON.stringify(requests[1]!.messages)}`;
    for (const secret of ['secret_code', 'CreditCard', '7654321', '{{']) expect(asked.includes(secret), secret).toBe(false);
    // 英文名里“客户”“产品”这样的通用词躲不开；该由文档抽到的，一个都不能提前出现
    const { classes, properties } = semantics.vocabulary;
    const answers = [...classes.values()].filter((c) => c.definedIn !== null || c.ancestors.some((a) => ['Campaign', 'Policy'].includes(a)) || (c.ancestors.includes('Product') && c.name !== 'Product'))
      .concat([...properties.values()].filter((p) => p.domain === 'Campaign') as never[]);
    expect(answers.length).toBeGreaterThan(20);
    for (const { name, label } of answers) for (const word of [name, label]) expect(new RegExp(`\\b${word}\\b`).test(asked) || (/[^\x00-\x7f]/.test(word) && asked.includes(word)), word).toBe(false);
  });

  test('结构不对的带着问题重来，三次还不对就算没有跑完；原句不对的不重来', async () => {
    const wrong = scripted(['不是 json', say({ ...card, kind: 'enum' }), say(card)]);
    const run = await extractDocuments(wrong.llm, 'm', docs, tables);
    expect([run.attempts.length, run.candidates]).toEqual([3, [card]]);
    expect(wrong.requests[1]!.messages.at(-1)!.content).toContain('不是合法的 json');
    expect(wrong.requests[2]!.messages.at(-1)!.content).toContain('candidates[0].kind');

    const never = await extractDocuments(scripted(['', '{}', '[]', say(card)]).llm, 'm', docs, tables);
    expect([never.attempts.length, never.candidates, never.problems.length > 0]).toEqual([3, null, true]);
  });

  test('原句在文档里找不到的扔掉，换行不算不同；同义词的原句里要有这个叫法', async () => {
    const kept = [card, cls('白金卡', '信用卡', '持有白金卡 的客户不参加'), synonym('免打扰', 'customer.marketing_opt_out', '登记过免打扰的不联系')];
    const { llm, requests } = scripted([say(
      ...kept, cls('黑金卡', '信用卡', '持有黑金卡的客户不参加'), synonym('勿扰', 'customer.marketing_opt_out', '登记过免打扰的不联系'), synonym('白金卡', '白金卡', '持有白金卡'),
    )]);
    const run = await extractDocuments(llm, 'm', docs, tables);
    expect(requests).toHaveLength(1);
    expect(run.candidates).toEqual(kept);
    expect(run.dropped.map((d) => d.reason)).toEqual(['文档里找不到这句原文', '原句里没有这个叫法', '和它说的概念是同一个词']);
  });

  test('原句要在写明的那一份里；对不上的那句去掉，剩下的还够就留着', async () => {
    const run = await extractDocuments(scripted([say(
      cls('财富客户', null, [2, '财富客户'], [1, '财富客户']), cls('渠道', null, [1, '渠道']), cls('渠道类', null, [3, '渠道']),
    )]).llm, 'm', docs, tables);
    expect(run.candidates).toEqual([cls('财富客户', null, [2, '财富客户'])]);
    expect(run.dropped.map((d) => [d.candidate.kind === 'class' && d.candidate.label, d.reason])).toEqual([['渠道', '文档里找不到这句原文'], ['渠道类', '文档里找不到这句原文']]);
  });

  test('提示词里的示例，自己就能通过核对', () => {
    const prompt = readTree('prompts/extract')['prompts/extract/document.md']!;
    const [, shown] = /## 示例\n\n([\s\S]*?)\n\n数据库里有/.exec(prompt)!;
    const samples = shown!.replace(/^> ?/gm, '').split(/===== 第 \d 份 =====\n/).slice(1).map((text, i) => ({ path: `${i}.md`, text }));
    const answer = [...prompt.matchAll(/```json\n([\s\S]*?)```/g)][1]![1]!;
    const run = readDocuments(samples, [{ content: answer, complete: true, ms: 0, usage: {} as never }]);
    expect([samples.length, run.problems, run.dropped, run.candidates!.length]).toEqual([2, [], [], 11]);
  });

  test('只有一份文档写的一项，不是一类东西都有的属性；文档讲的那个活动，不是一类', async () => {
    const quota = property('名额', '活动', [1, '名额 100 个'], [2, '名额 50 个']);
    const run = await extractDocuments(scripted([say(
      quota, property('每档返现', '活动', [2, '每档返现 5 元']), property('上限', '活动', [1, '名额 100 个'], [1, '名额 100 个']), property('下限', '活动', [1, '名额 100 个'], [2, '名额 99 个']),
      cls('金卡节活动', '活动', '金卡节活动'), cls('存钱月', '活动', [2, '存钱月']), card,
    )]).llm, 'm', docs, tables);
    expect(run.candidates).toEqual([quota, card]);
    expect(run.dropped.map((d) => d.reason)).toEqual([...Array(3).fill('只有一份文档写了'), ...Array(2).fill('是一份文档讲的那个活动，不是一类')]);
  });
});

describe('上限', () => {
  const costing = (usd: number): { llm: Llm; count: () => number } => {
    let n = 0;
    return { count: () => n, llm: async () => { n += 1; return { message: { role: 'assistant', content: '', refusal: null }, complete: true, ms: 0, usage: { cacheHitTokens: 0, cacheMissTokens: 0, outputTokens: 0, reasoningTokens: 0, costUsd: usd } }; } };
  };
  const request = { purpose: 'x', model: 'deepseek-flash', messages: [{ role: 'user' as const, content: '问' }], thinking: false, json: false };
  // 谷时。输出写满上限是 65,536 × 0.6 / 100 万，约 0.0393 美元，一次最多就是这么多
  beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-12-31T05:00:00Z'), toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });

  test('次数到了不再发，同时发也不会多', async () => {
    const { llm, count } = costing(0);
    const capped = limited(llm, { calls: 4, usd: 1 });
    const results = await Promise.allSettled(Array.from({ length: 9 }, () => capped(request)));
    expect([count(), results.filter((r) => r.status === 'rejected').length]).toEqual([4, 5]);
  });

  test('再调一次最多花多少，超得过上限就不发，第一次也一样', async () => {
    const { llm, count } = costing(0.02);
    const capped = limited(llm, { calls: 9, usd: 0.07 });
    await capped(request);
    await capped(request);
    await expect(capped(request)).rejects.toThrow('已经花了 0.0400 美元');
    expect(count()).toBe(2);
    await expect(limited(llm, { calls: 9, usd: 0.03 })(request)).rejects.toThrow('可能超过 0.03 美元');
  });

  // 2026-12-31 真的超过：上限 0.15 美元，按前面最贵的一次 0.0445 预留，同时跑的两次花了 0.0566 和 0.0611，合计 0.1654
  test('后面的比前面的贵，同时在跑，合起来也不超', async () => {
    let n = 0;
    const llm: Llm = async (r) => { n += 1; return costing(n === 1 ? 0.005 : 0.039).llm(r); };
    const capped = limited(llm, { calls: 99, usd: 0.1 });
    await capped(request);
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => capped(request)));
    expect(results.filter((r) => r.status === 'fulfilled').length).toBe(2);
    const spent = 0.005 + 2 * 0.039;
    expect(spent).toBeLessThan(0.1);
  });

  test('峰时按两倍算；不知道单价的不发', async () => {
    const { llm } = costing(0.02);
    vi.setSystemTime(new Date('2026-12-31T01:10:00Z'));
    await expect(limited(llm, { calls: 9, usd: 0.07 })(request)).rejects.toThrow('可能超过 0.07 美元');
    await expect(limited(llm, { calls: 9, usd: 1 })({ ...request, model: '别的' })).rejects.toThrow('不知道单价');
  });
});

describe('和手写的本体比', () => {
  const runOf = (...candidates: NonNullable<DocumentRun['candidates']>): DocumentRun => ({ attempts: [], candidates, dropped: [], problems: [] });
  const runs = [
    runOf(card, cls('白金卡', '信用卡', '持有白金卡'), cls('整存整取', 'product', '整存整取'), property('披露语', '信用卡类活动', 'q'), property('活动时间', '营销活动', 'q')),
    runOf(cls('信用卡类活动', null, [2, '另一句']), cls('零存整取', '定期存款', '零存整取'), synonym('免打扰', 'customer.marketing_opt_out', 'q'), synonym('营销免打扰', 'customer.marketing_opt_out', 'q'), synonym('渠道', 'customer', 'q'), cls('客户', null, 'q')),
  ];
  const { judged, expected } = scoreDocuments(runs, docs, tables, semantics);
  const of = (label: string) => judged.find((c) => c.label === label)!;
  const foundOf = (name: string, kind = 'class') => expected.find((e) => e.name === name && e.kind === kind);

  test('几遍抽到同一条的并成一条，留着每份的原句，数得出几遍抽到', () => {
    expect(merge(runs).filter((c) => c.label === '信用卡类活动')).toEqual([expect.objectContaining({ times: 2, places: [{ doc: 1, quote: '本活动属于信用卡类活动' }, { doc: 2, quote: '另一句' }] })]);
    expect([of('白金卡').times, foundOf('CardCampaign')!.times, foundOf('LumpSumDeposit')!.times, foundOf('AffluentCustomer')!.times]).toEqual([1, 2, 1, 0]);
  });

  test('对上的、表结构已经有的、多抽的分得开，定义不同的说得出来', () => {
    expect(Object.fromEntries(judged.map((c) => [c.label, c.status]))).toEqual({
      信用卡类活动: 'expected', 白金卡: 'extra', 整存整取: 'expected', 披露语: 'expected', 活动时间: 'expected',
      零存整取: 'expected', 免打扰: 'extra', 营销免打扰: 'expected', 渠道: 'extra', 客户: 'known',
    });
    expect(of('整存整取').differences).toEqual(['上级：抽出来是product，本体里是定期存款']);
    expect(of('零存整取').differences).toEqual([]);
    expect(of('信用卡类活动').differences).toEqual(['上级：抽出来是没有写，本体里是营销活动']);
    expect(of('披露语').differences).toEqual(['属于：抽出来是信用卡类活动，本体里是营销活动']);
    expect(of('渠道').differences).toEqual(['本体里“渠道”说的是触达渠道']);
  });

  test('漏了什么；一句“活动时间”算开始和结束两个都抽到', () => {
    expect([foundOf('validFrom', 'property')!.found, foundOf('validTo', 'property')!.found]).toEqual(['before', 'before']);
    expect(foundOf('CardCampaign')).toMatchObject({ literal: true, found: 'word' });
    expect(foundOf('AffluentCustomer')).toMatchObject({ literal: true, found: null });
    expect(foundOf('priority', 'property')).toMatchObject({ literal: false, found: null });
    // 绑了表的不归文档管
    expect([foundOf('Customer'), foundOf('riskLevel', 'property')]).toEqual([undefined, undefined]);
    expect(expected.filter((e) => e.kind === 'synonym' && e.name === 'marketingOptOut').map((e) => [e.label, e.found])).toEqual([['营销免打扰', 'word']]);
  });

  test('表和列的中文名，漏写的算不同', () => {
    const names = readNames({ content: '{"tables":{"customer":"客户"},"columns":{"contact.channel":"渠道","customer.marketing_opt_out":"是否退订"}}', complete: true, ms: 0, usage: {} as never });
    if (!('value' in names)) throw new Error('没有读出来');
    expect(Object.fromEntries(scoreNames(names.value, tables, semantics).map((n) => [n.at, [n.proposed, n.same]]))).toEqual({
      customer: ['客户', true], product: [null, false], contact: [null, false], 'contact.channel': ['渠道', true], 'customer.marketing_opt_out': ['是否退订', false], 'contact.customer_id': [null, false],
    });
  });

  test('报告里漏的、多的、扔掉的都在', () => {
    const dropped = [{ candidate: cls('黑金卡', null, '甲|乙'), reason: '文档里找不到这句原文' }];
    const report = reportOf({ model: 'm', docs, runs: [{ ...runs[0]!, dropped }, runs[1]!], each: runs.map((run) => scoreDocuments([run], docs, tables, semantics)), failures: ['c：断了'], judged, expected, names: [], costs: [0.001, 0.002] });
    for (const line of ['| 至少两遍 | 类 | 1 | 1 | 0 | 0 |', '调用 2 次，0.0030 美元', '- c：断了', '| 属性 | 优先级 `priority` | 没有这个词，要概括 |', '| 白金卡 | 信用卡 | 说明 | 1/2 | 1 份：x | 持有白金卡 |', '| 黑金卡 | 1 | 文档里找不到这句原文 | 甲\\|乙 |']) expect(report).toContain(line);
  });

  test('事先写好的说法指得到本体里的词，文档都在', async () => {
    const { BEFORE, AFTER } = await import('../../evals/extract-aliases.ts');
    const { classes, properties } = semantics.vocabulary;
    for (const name of [...Object.keys(BEFORE), ...Object.keys(AFTER)]) expect(classes.has(name) || properties.has(name), name).toBe(true);
    expect(Object.keys(readTree('campaign_docs'))).toHaveLength(20);
  });
});
