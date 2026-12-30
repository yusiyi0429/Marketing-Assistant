// 从活动文档抽候选：模型用按脚本应答的假实现，不联网。看程序怎么核对、怎么和手写的本体比、上限管不管用。
import { describe, expect, test } from 'vitest';
import { reportOf } from '../../evals/extract-report.ts';
import { merge, scoreDocuments, scoreNames } from '../../evals/extract-score.ts';
import type { Judged, TableCandidate } from '../../src/extract/candidate.ts';
import { describeTables, extractDocument, proposeNames, readNames, type DocumentRun } from '../../src/extract/documents.ts';
import type { Llm } from '../../src/llm/client.ts';
import { limited } from '../../src/llm/limit.ts';
import { scripted } from '../../src/llm/scripted.ts';
import { readSemantics, readTree } from '../fixtures.ts';

const semantics = readSemantics();
const doc = { path: 'campaign_docs/x.md', text: '# 金卡节活动方案\n\n本活动属于信用卡类活动。\n\n整存整取、零存整取都算定期存款。持有白金卡\n的客户不参加。登记过免打扰的不联系。\n' };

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

const cls = (label: string, parent: string | null, quote: string) => ({ kind: 'class' as const, label, name: 'X', parent, definition: '说明', quote });
const property = (label: string, of: string, quote: string) => ({ kind: 'property' as const, label, name: 'x', of, type: 'text' as const, definition: '说明', quote });
const synonym = (phrase: string, of: string, quote: string) => ({ kind: 'synonym' as const, phrase, of, quote });
const say = (...candidates: object[]) => JSON.stringify({ candidates });
const card = cls('信用卡类活动', null, '本活动属于信用卡类活动');

describe('问模型', () => {
  test('提示词里只有表名、列名、类型，没有手写本体的说法，也没有数据里的取值', async () => {
    const { llm, requests } = scripted([say(card), '{"tables":{},"columns":{}}']);
    await extractDocument(llm, 'm', doc, tables);
    await proposeNames(llm, 'm', tables);
    const [system, user] = requests[0]!.messages.map((m) => m.content as string);
    expect(user).toBe(doc.text);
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
    const run = await extractDocument(wrong.llm, 'm', doc, tables);
    expect([run.attempts.length, run.candidates]).toEqual([3, [card]]);
    expect(wrong.requests[1]!.messages.at(-1)!.content).toContain('不是合法的 json');
    expect(wrong.requests[2]!.messages.at(-1)!.content).toContain('candidates[0].kind');

    const never = await extractDocument(scripted(['', '{}', '[]', say(card)]).llm, 'm', doc, tables);
    expect([never.attempts.length, never.candidates, never.problems.length > 0]).toEqual([3, null, true]);
  });

  test('原句在文档里找不到的扔掉，换行不算不同；同义词的原句里要有这个叫法', async () => {
    const kept = [card, cls('白金卡', '信用卡', '持有白金卡 的客户不参加'), synonym('免打扰', 'customer.marketing_opt_out', '登记过免打扰的不联系')];
    const { llm, requests } = scripted([say(
      ...kept, cls('黑金卡', '信用卡', '持有黑金卡的客户不参加'), synonym('勿扰', 'customer.marketing_opt_out', '登记过免打扰的不联系'), synonym('白金卡', '白金卡', '持有白金卡'),
    )]);
    const run = await extractDocument(llm, 'm', doc, tables);
    expect(requests).toHaveLength(1);
    expect(run.candidates).toEqual(kept);
    expect(run.dropped.map((d) => d.reason)).toEqual(['文档里找不到这句原文', '原句里没有这个叫法', '和它说的概念是同一个词']);
  });
});

describe('上限', () => {
  const costing = (usd: number): { llm: Llm; count: () => number } => {
    let n = 0;
    return { count: () => n, llm: async () => { n += 1; return { message: { role: 'assistant', content: '', refusal: null }, complete: true, ms: 0, usage: { cacheHitTokens: 0, cacheMissTokens: 0, outputTokens: 0, reasoningTokens: 0, costUsd: usd } }; } };
  };
  const request = { purpose: 'x', model: 'm', messages: [], thinking: false, json: false };

  test('次数到了不再发，同时发也不会多', async () => {
    const { llm, count } = costing(0);
    const capped = limited(llm, { calls: 4, usd: 1 });
    const results = await Promise.allSettled(Array.from({ length: 9 }, () => capped(request)));
    expect([count(), results.filter((r) => r.status === 'rejected').length]).toEqual([4, 5]);
  });

  test('费用到了不再发', async () => {
    const { llm, count } = costing(0.02);
    const capped = limited(llm, { calls: 9, usd: 0.05 });
    await capped(request);
    await capped(request);
    await expect(capped(request)).rejects.toThrow('已经花了 0.0400 美元');
    expect(count()).toBe(2);
  });

  // 2026-12-30 真的超过：上限 0.06 美元，五次同时在跑没有算进去，花了 0.1188
  test('同时在跑的按最贵的一次预留，合起来不超', async () => {
    const { llm, count } = costing(0.02);
    const capped = limited(llm, { calls: 99, usd: 0.07 });
    await capped(request);
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => capped(request)));
    expect([count(), results.filter((r) => r.status === 'fulfilled').length]).toEqual([3, 2]);
  });
});

describe('和手写的本体比', () => {
  const runOf = (name: string, ...candidates: NonNullable<DocumentRun['candidates']>): DocumentRun => ({ doc: `campaign_docs/${name}.md`, attempts: [], candidates, dropped: [], problems: [] });
  const runs = [
    runOf('a', card, cls('白金卡', '信用卡', '持有白金卡'), cls('整存整取', 'product', '整存整取'), property('披露语', '信用卡类活动', 'q'), property('活动时间', '营销活动', 'q')),
    runOf('b', card, cls('零存整取', '定期存款', '零存整取'), synonym('免打扰', 'customer.marketing_opt_out', 'q'), synonym('营销免打扰', 'customer.marketing_opt_out', 'q'), synonym('渠道', 'customer', 'q'), cls('客户', null, 'q')),
  ];
  const docs = [doc, { path: 'campaign_docs/y.md', text: '营销免打扰，财富客户，渠道' }];
  const { judged, expected } = scoreDocuments(runs, docs, tables, semantics);
  const of = (label: string) => judged.find((c) => c.label === label)!;
  const foundOf = (name: string, kind = 'class') => expected.find((e) => e.name === name && e.kind === kind);

  test('几份文档抽到同一条的并成一条，留着每份的原句', () => {
    expect(merge(runs).filter((c) => c.label === '信用卡类活动')).toEqual([expect.objectContaining({ places: [{ doc: 'campaign_docs/a.md', quote: card.quote }, { doc: 'campaign_docs/b.md', quote: card.quote }] })]);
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
    const report = reportOf({ model: 'm', runs: [{ ...runs[0]!, dropped }, runs[1]!], failures: ['c：断了'], judged, expected, names: [], costs: [0.001, 0.002] });
    for (const line of ['调用 2 次，0.0030 美元', '- c：断了', '| 属性 | 优先级 `priority` | 没有这个词，要概括 |', '| 白金卡 | 信用卡 | 说明 | 1 份：a | 持有白金卡 |', '| 黑金卡 | a | 文档里找不到这句原文 | 甲\\|乙 |']) expect(report).toContain(line);
  });

  test('事先写好的说法指得到本体里的词，文档都在', async () => {
    const { BEFORE, AFTER } = await import('../../evals/extract-aliases.ts');
    const { classes, properties } = semantics.vocabulary;
    for (const name of [...Object.keys(BEFORE), ...Object.keys(AFTER)]) expect(classes.has(name) || properties.has(name), name).toBe(true);
    expect(Object.keys(readTree('campaign_docs'))).toHaveLength(20);
  });
});
