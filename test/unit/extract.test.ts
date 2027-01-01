// 抽候选：口径里抽出哪些客群和函数，和手写的本体比出什么，一条候选口径能不能用，报告怎么写。
// 从口径抽的用现在的口径文件；和本体比的另搭一个小本体，图书馆借书，和银行不相干。
import { describe, expect, test } from 'vitest';
import { stringify } from 'yaml';
import type { TableCandidate, Values } from '../../src/extract/candidate.ts';
import { beyondReach, compareRules, compareTables, coverageOf } from '../../src/extract/compare.ts';
import type { Extraction } from '../../src/extract/extract.ts';
import { reportOf } from '../../src/extract/report.ts';
import { extractRules } from '../../src/extract/rules.ts';
import { compileCondition, usabilityOf } from '../../src/extract/usable.ts';
import { parseRules, RuleProblems } from '../../src/rules/load.ts';
import type { Condition } from '../../src/rules/schema.ts';
import type { Semantics } from '../../src/semantic/semantics.ts';
import type { ClassTerm, PropertyTerm } from '../../src/semantic/vocabulary.ts';
import { readSemantics, readTree } from '../fixtures.ts';

const semantics = readSemantics();
const files = readTree('rules', 'functions');
const extracted = (changed: Record<string, string>) => extractRules(parseRules(changed));
const segmentsIn = (changed: Record<string, string>) => extracted(changed).filter((c) => c.kind === 'segment');
const functionsIn = (changed: Record<string, string>) => extracted(changed).filter((c) => c.kind === 'function');
const rulesOf = (c: { places: { rule: string }[] }) => c.places.map((p) => p.rule).sort();

/** 只有这几个活动的一套口径。 */
const campaigns = (...whens: object[]): Record<string, string> => Object.fromEntries(whens.map((when, i) => [`rules/campaigns/c${i + 1}.yaml`, stringify({
  rule: `R-${i + 1}`, campaign: `C${i + 1}`, version: 1, effective: { from: '2026-01-01', to: '2026-12-31' }, subject: 'Customer', when, source: { doc: 'x.md', section: '一' },
})]));
const policy = (unless: object) => ({ 'rules/policies/p.yaml': stringify({ policy: 'P', applies_to: 'Campaign', version: 1, subject: 'Customer', unless }) });
const segment = (name: string, when: object) => ({ [`rules/segments/${name}.yaml`]: stringify({ segment: name, version: 1, subject: 'Customer', when }) });
const holds = (cls: string): Condition => ({ exists: { link: 'holds', where: { all: [{ path: 'ofProduct', is_a: cls }] } } });
const isOld: Condition = { path: 'daysSinceOpen', op: '>=', value: 365 };

describe('从现有的口径抽', () => {
  test('两个以上活动写了同样条件的，抽成客群，写明在哪几个活动里', () => {
    // 照 rules/campaigns/ 数的
    expect(segmentsIn(files).map((c) => [c.when, rulesOf(c)])).toEqual(expect.arrayContaining([
      [holds('CreditCard'), ['R-25', 'R-26', 'R-27']],
      [isOld, ['R-29', 'R-31']],
      [{ not_exists: { link: 'holds', where: { all: [{ path: 'ofProduct', is_a: 'TimeDeposit' }] } } }, ['R-21', 'R-22']],
      [{ exists: { link: 'hasTransaction', where: { all: [{ path: 'daysSinceTxn', op: '<', value: 60 }, { path: 'kind', op: '=', value: 'payroll' }] } } }, ['R-13', 'R-21', 'R-24', 'R-29']],
      [{ exists: { link: 'holds', where: { all: [{ path: 'ofProduct', is_a: 'TimeDeposit' }, { path: 'daysToMaturity', op: 'between', value: [0, 30] }] } } }, ['R-12', 'R-20']],
      [{ avg: { link: 'hasMonthlyAsset', path: 'avgAum', where: { all: [{ path: 'monthsAgo', op: 'between', value: [1, 3] }] }, op: '>=', value: 500000 } }, ['R-16', 'R-27']],
    ]));
    expect(segmentsIn(files)).toHaveLength(6);
  });

  test('汇总按算法抽成函数，数换成参数，每处用法只记一次', () => {
    const functions = functionsIn(files);
    const used = Object.entries(files).filter(([file]) => file.startsWith('rules/')).reduce((sum, [, text]) => sum + [...text.matchAll(/^(?!order:).*\{function: /gm)].length, 0); // 名单的排法不是口径的条件
    expect([functions.length, functions.reduce((sum, c) => sum + c.places.length, 0)]).toEqual([7, used]);
    const spends = functions.find((c) => 'count' in c.compute && c.compute.count.link === 'hasTransaction')!;
    expect(spends.compute).toEqual({ count: { link: 'hasTransaction', where: { all: [{ path: 'daysSinceTxn', op: '<', value: '$days_since_txn' }, { path: 'kind', op: '=', value: 'card_spend' }] } } });
    expect([spends.seen.map((s) => s.days_since_txn).sort(), rulesOf(spends)]).toEqual([[30, 90], ['HighFrequencySpender', 'R-26', 'R-28']]);
    // 写在客群里的算在客群头上，引用这个客群的两个活动不再各算一次
    const assets = functions.find((c) => 'avg' in c.compute)!;
    expect([assets.seen, rulesOf(assets)]).toEqual([[{ months_ago_from: 1, months_ago_to: 3 }], ['AffluentCustomer']]);
  });

  test('出处指得到那一行', () => {
    for (const { places, name } of extracted(files)) {
      for (const { file, line } of places) expect(files[file]!.split('\n')[line! - 1], `${name} 在 ${file}`).toMatch(/^\s*- (\{(is_a|path|function)|exists:|not_exists:)/);
    }
  });

  test('名字不重，函数和参数的名字存得了发布', () => {
    const candidates = extracted(files);
    expect(new Set(candidates.map((c) => c.name)).size).toBe(candidates.length);
    for (const c of functionsIn(files)) for (const name of [c.name, ...Object.keys(c.seen[0]!)]) expect(name).toMatch(/^[a-z][a-z0-9_]*$/);
    const twice = functionsIn(campaigns({ all: [{ count: { link: 'hasTransaction', where: { any: [{ path: 'daysSinceTxn', op: '<', value: 30 }, { path: 'daysSinceTxn', op: '>', value: 90 }] }, op: '>', value: 0 } }] }));
    expect(twice[0]!.seen).toEqual([{ days_since_txn: 30, days_since_txn2: 90 }]);
  });

  test('字段、条件、取值换个先后，套一层只有一条的 all，加了引文，都还是同样的条件', () => {
    const one = { exists: { link: 'hasContact', where: { all: [{ path: 'channel', op: 'in', value: ['phone', 'sms'] }, { path: 'daysSinceContact', op: '<', value: 30 }] } } };
    const other = { all: [{ quote: '近 30 天联系过', exists: { where: { all: [{ value: 30, op: '<', path: 'daysSinceContact' }, { any: [{ value: ['sms', 'phone'], path: 'channel', op: 'in' }] }] }, link: 'hasContact' } }] };
    const [found, ...rest] = segmentsIn(campaigns({ all: [one, isOld] }, { all: [holds('Fund'), other] }));
    expect([rest, rulesOf(found!)]).toEqual([[], ['R-1', 'R-2']]);
    const idsIn = (...whens: object[]) => extracted(campaigns(...whens)).map((c) => c.id).sort();
    expect(idsIn({ all: [one, isOld] }, { all: [isOld, one] })).toEqual(idsIn({ all: [isOld, one] }, { all: [one, isOld] }));
    // between 的两头不能换
    const between = (value: number[]) => ({ path: 'daysSinceOpen', op: 'between', value });
    expect(segmentsIn(campaigns({ all: [between([1, 9])] }, { all: [between([9, 1])] }))).toEqual([]);
  });

  test('整组重复的，那一组也算；一个活动里写两遍的不算重复', () => {
    const whole = { any: [isOld, holds('Fund')] };
    const found = segmentsIn(campaigns({ all: [whole, holds('CreditCard'), holds('CreditCard')] }, { all: [holds('WealthProduct'), whole] }));
    expect(found.map((c) => [c.when, rulesOf(c)])).toEqual(expect.arrayContaining([[{ any: expect.arrayContaining(whole.any) }, ['R-1', 'R-2']], [isOld, ['R-1', 'R-2']], [holds('Fund'), ['R-1', 'R-2']]]));
    expect(found).toHaveLength(3); // 持有信用卡只有一个活动写
  });

  test('策略写的是排除条件，不抽客群，但是里面的汇总照样抽', () => {
    const often = { count: { link: 'hasContact', where: { all: [{ path: 'daysSinceContact', op: '<', value: 7 }] }, op: '>', value: 1 } };
    const found = extracted({ ...campaigns({ all: [isOld] }), ...policy({ any: [isOld, often] }) });
    expect(found.map((c) => [c.kind, rulesOf(c)])).toEqual([['function', ['P']]]);
  });

  test('不属于某客群的照原样留着，不当成属于；指定的活动不是能换的数', () => {
    const notPayroll: Condition = { is_not_a: 'PayrollCustomer' };
    const often = (campaign: string) => ({ count: { link: 'hasAnswer', where: { all: [{ path: 'answerAbout', op: '=', value: campaign }] }, op: '>=', value: 1 } });
    const written = { ...campaigns({ all: [notPayroll, often('PensionWeek')] }, { all: [notPayroll, often('LargeCertificate')] }), ...segment('PayrollCustomer', { all: [isOld] }) };
    expect(segmentsIn(written).map((c) => [c.name, c.when, rulesOf(c)])).toEqual([['NotPayrollCustomer', notPayroll, ['R-1', 'R-2']]]);
    expect(functionsIn(written).map((c) => [c.seen, rulesOf(c)])).toEqual([[[{}], ['R-1']], [[{}], ['R-2']]]);
  });

  test('先读哪个文件，结果都一样', () => {
    expect(extracted(Object.fromEntries(Object.entries(files).reverse()))).toEqual(extracted(files));
  });
});

describe('口径抽出来的，和手写的客群、函数比', () => {
  const compared = (changed: Record<string, string>) => compareRules(extracted(changed), parseRules(changed), semantics.vocabulary);
  const missedIn = (changed: Record<string, string>) => Object.fromEntries(compared(changed).scores.flatMap((s) => s.missed.map((m) => [m.name, m.reason])));
  const ONCE = '只有 1 个活动用到，两个以上才提';
  /** 现在就漏着的客群：给新活动准备的，写着同样条件的活动不到两个。 */
  const MISSED = {
    DormantCustomer: ONCE, FundCustomer: ONCE, NearRetirementCustomer: ONCE, NewCustomer: ONCE, SeniorCustomer: ONCE, WealthProductMaturityCustomer: ONCE, YoungCustomer: ONCE, HighFrequencySpender: '没有活动用到',
  };

  test('客群按条件对，函数按算法对，不看名字', () => {
    const { inOntology, scores } = compared(files);
    expect(scores.map((s) => [s.kind, s.candidates, s.matched, s.different, s.extra, s.reference, s.missed.length])).toEqual([['segment', 6, 4, 0, 2, 12, 8], ['function', 7, 7, 1, 0, 7, 0]]);
    expect(missedIn(files)).toEqual(MISSED);
    const matches = extracted(files).flatMap((c) => { const term = inOntology.get(c.id); return term ? [[term.name, rulesOf(c).length]] : []; });
    expect(Object.fromEntries(matches)).toEqual({
      PayrollCustomer: 4, CreditCardHolder: 3, AffluentCustomer: 2, NearMaturityTimeDepositCustomer: 2,
      phone_contacts: 1, connected_calls: 3, card_spend_count: 3, card_spend_total: 1, demand_deposit_total: 2, average_assets: 1, platinum_card_count: 1,
    });
  });

  test('定义里固定的数，说出是哪一处', () => {
    const { inOntology } = compared(files);
    expect([...inOntology.values()].filter((t) => t && t.differences.length > 0)).toEqual([
      { name: 'average_assets', label: expect.any(String), differences: ['months_ago_from：抽出来可以换，定义里固定是 1'] },
    ]);
  });

  test('只有一个活动用到的客群，漏抽，说得出原因', () => {
    const { ['rules/campaigns/time_deposit_renewal.yaml']: _, ...rest } = files;
    expect(missedIn(rest)).toEqual({ ...MISSED, NearMaturityTimeDepositCustomer: ONCE });
  });

  test('没有口径用到的函数和客群，漏抽', () => {
    const unused = `function: fund_total\nlabel: 基金合计\ndescription: 基金\non: Customer\ncompute:\n  sum: {link: holds, path: amount, where: {all: [{path: ofProduct, is_a: Fund}]}}\n`;
    expect(missedIn({ ...files, 'functions/fund_total.yaml': unused })).toEqual({ ...MISSED, fund_total: '没有口径用到' });
    const { ['rules/campaigns/time_deposit_renewal.yaml']: _a, ['rules/campaigns/pension_week.yaml']: _b, ...rest } = files;
    expect(missedIn(rest)).toEqual({ ...MISSED, NearMaturityTimeDepositCustomer: '没有活动用到', NearRetirementCustomer: '没有活动用到' });
  });

  test('两个函数算法一样的，对上参数多的那个，另一个写明原因', () => {
    const fixed = (days: number) => `function: calls_${days}\nlabel: 近 ${days} 天电话\ndescription: 电话\non: Customer\ncompute:\n  count: {link: hasContact, where: {all: [{path: channel, op: "=", value: phone}, {path: daysSinceContact, op: "<", value: ${days}}]}}\n`;
    // 口径里填过 90，没有填过 10
    expect(missedIn({ ...files, 'functions/calls_10.yaml': fixed(10), 'functions/calls_90.yaml': fixed(90) })).toEqual({
      ...MISSED, calls_10: '没有口径用到', calls_90: '算法和 phone_contacts 一样，口径里的用法都算在它那边',
    });
  });
});

// ---------- 小本体：客户借书。借阅的书没有外键，罚款这张表库里没有，画册一直没有人借 ----------

const named = (name: string, label: string) => ({ name, label, synonyms: [], comment: null, unit: null });
const cls = (name: string, label: string, above: string[] = [], below: string[] = []): [string, ClassTerm] => [name, { ...named(name, label), ancestors: [name, ...above], descendants: [name, ...below], definedIn: null, disclosure: null, dealsIn: [] }];
const property = (name: string, label: string, domain: string, range: string, more: Partial<PropertyTerm> = {}): [string, PropertyTerm] =>
  [name, { ...named(name, label), kind: range.startsWith('xsd:') ? 'data' : 'object', domain, range, inverseOf: null, derived: null, recordName: null, ...more }];
const anything = { required: false, oneOf: null, min: null, max: null };

const library: Semantics = {
  vocabulary: {
    classes: new Map([
      cls('Customer', '客户'), cls('Loan', '借阅'), cls('Item', '馆藏', [], ['Book', 'Novel', 'Atlas']), cls('Book', '图书', ['Item'], ['Novel']),
      cls('Novel', '小说', ['Book', 'Item']), cls('Atlas', '画册', ['Item']), cls('Fine', '罚款'), cls('Campaign', '活动'),
    ]),
    properties: new Map([
      property('level', '级别', 'Customer', 'xsd:integer'), property('joinedOn', '办卡日期', 'Customer', 'xsd:date'),
      property('daysJoined', '办卡天数', 'Customer', 'xsd:integer', { derived: { from: 'joinedOn', by: 'daysSince' } }),
      property('monthsJoined', '办卡月数', 'Customer', 'xsd:integer', { derived: { from: 'joinedOn', by: 'monthsSince' } }),
      property('loanOf', '借书的人', 'Loan', 'Customer'), property('borrowed', '借过', 'Customer', 'Loan', { inverseOf: 'loanOf' }),
      property('ofItem', '借的什么', 'Loan', 'Item'), property('state', '状态', 'Loan', 'xsd:string'), property('remark', '备注', 'Loan', 'xsd:string'),
      property('dueOn', '应还日期', 'Loan', 'xsd:date'), property('daysToDue', '还有几天到期', 'Loan', 'xsd:integer', { derived: { from: 'dueOn', by: 'daysUntil' } }),
      property('fined', '罚了多少', 'Fine', 'xsd:decimal'), property('suitableFor', '适合', 'Customer', 'Campaign'), property('contactableFor', '能联系', 'Customer', 'Campaign'),
    ]),
    enumValues: ['open', 'closed', 'lost'].map((code) => ({ ...named(code, `状态 ${code}`), property: 'state', code })),
  },
  constraints: [
    { ...anything, class: 'Customer', property: 'level', required: true, min: 1, max: 3 }, { ...anything, class: 'Customer', property: 'joinedOn', required: true },
    { ...anything, class: 'Loan', property: 'state', required: true, oneOf: ['open', 'closed', 'lost'] }, { ...anything, class: 'Loan', property: 'ofItem', required: true },
  ],
  bindings: [
    { class: 'Customer', table: 'customer', key: 'customer_id', columns: new Map([['level', 'level'], ['joinedOn', 'joined_on']]), links: new Map(), classColumn: null },
    { class: 'Loan', table: 'loan', key: 'loan_id', columns: new Map([['state', 'state'], ['remark', 'remark'], ['dueOn', 'due_on']]), links: new Map([['loanOf', 'x:Customer/{customer_id}'], ['ofItem', 'x:Item/{item_id}']]), classColumn: null },
    { class: 'Item', table: 'item', key: 'item_id', columns: new Map(), links: new Map(), classColumn: 'item_type' },
    { class: 'Fine', table: 'fine', key: 'fine_id', columns: new Map([['fined', 'amount']]), links: new Map(), classColumn: null },
  ],
  campaigns: [], policies: [],
};

const data = { count: 40, unit: '行' };
const common = (kind: string, name: string, at: string) => ({ id: `${kind}:${at}`, name, source: 'tables' as const, table: at.split('.')[0]!, column: at.split('.')[1]!, data });
const table = (name: string, at: string): TableCandidate => ({ ...common('class', name, at), kind: 'class' });
const column = (name: string, of: string, at: string, type = 'xsd:string', required = true, values: Values | null = null): TableCandidate => ({ ...common('property', name, at), kind: 'property', of, type, required, values });
const relation = (name: string, of: string, to: string, at: string): TableCandidate => ({ ...common('relation', name, at), kind: 'relation', of, to });
const inverse = (name: string, to: string, back: string, at: string): TableCandidate => ({ ...common('inverse', name, at), kind: 'inverse', to, relation: back });
const derived = (name: string, of: string, from: string, by: 'daysSince' | 'daysUntil', at: string): TableCandidate => ({ ...common('derived', name, at), kind: 'derived', of, from, by, basis: '因为这样' });
const subclass = (code: string, parent: string, at: string): TableCandidate => ({ ...common('subclass', code, at), id: `subclass:${code}`, kind: 'subclass', code, parent });

const candidates: TableCandidate[] = [
  table('Customer', 'customer'), column('level', 'Customer', 'customer.level', 'xsd:decimal', false),
  column('joinedOn', 'Customer', 'customer.joined_on', 'xsd:date'), derived('daysSinceJoinedOn', 'Customer', 'joinedOn', 'daysSince', 'customer.joined_on'), subclass('Gold', 'Customer', 'customer.customer_type'),
  table('Loan', 'loan'), relation('loanCustomer', 'Loan', 'Customer', 'loan.customer_id'), inverse('hasLoan', 'Loan', 'loanCustomer', 'loan.customer_id'), column('itemId', 'Loan', 'loan.item_id'),
  column('state', 'Loan', 'loan.state', 'xsd:string', true, { listed: ['open', 'closed', 'paused'].map((code) => ({ code, rows: 13 })) }),
  column('dueOn', 'Loan', 'loan.due_on', 'xsd:date', false), derived('daysSinceDueOn', 'Loan', 'dueOn', 'daysSince', 'loan.due_on'),
  table('Item', 'item'), subclass('Novel', 'Item', 'item.item_type'), column('title', 'Item', 'item.title'), column('scannedAt', 'Item', 'item.scanned_at', 'xsd:dateTime'),
  table('Visit', 'visit'), relation('visitCustomer', 'Visit', 'Customer', 'visit.customer_id'), inverse('hasVisit', 'Visit', 'visitCustomer', 'visit.customer_id'), column('door', 'Visit', 'visit.door'),
  table('Shelf', 'shelf'), column('floor', 'Shelf', 'shelf.floor', 'xsd:integer'),
];
const skipped = [{ table: 'loan', column: 'loan_id', reason: '主键，用来拼 IRI' }, { table: 'item', column: 'item_type', reason: '取值是下级类' }];
const compared = compareTables(candidates, skipped, library);
const idOf = (name: string) => candidates.find((c) => c.name === name)!.id;

describe('表结构抽出来的，和手写的本体比', () => {
  test('按表和列对，不看名字；没有绑定的是多抽', () => {
    const termOf = (name: string) => compared.inOntology.get(idOf(name))?.name ?? null;
    expect(Object.fromEntries(candidates.map((c) => [c.name, termOf(c.name)]))).toEqual({
      Customer: 'Customer', level: 'level', joinedOn: 'joinedOn', daysSinceJoinedOn: 'daysJoined', Gold: null,
      Loan: 'Loan', loanCustomer: 'loanOf', hasLoan: 'borrowed', itemId: 'ofItem', state: 'state', dueOn: 'dueOn', daysSinceDueOn: 'daysToDue',
      Item: 'Item', Novel: 'Novel', title: null, scannedAt: null, Visit: null, visitCustomer: null, hasVisit: null, door: null, Shelf: null, floor: null,
    });
  });

  test('定义哪里不同', () => {
    const differencesOf = (name: string) => compared.inOntology.get(idOf(name))!.differences;
    expect(differencesOf('level')).toEqual(['类型：抽出来是数字，本体里是整数', '必填：抽出来是可以是空的，本体里是必填']);
    expect(differencesOf('Novel')).toEqual(['上级：抽出来是馆藏，本体里是图书']);
    expect(differencesOf('itemId')).toEqual(['本体里是关系，指向馆藏']);
    expect(differencesOf('state')).toEqual(['取值：没有抽到 lost', '取值：多出 paused']);
    expect(differencesOf('daysSinceDueOn')).toEqual(['换算：抽出来是到基准日过了几天，本体里是离基准日还有几天']);
    for (const name of ['Customer', 'Loan', 'Item', 'loanCustomer', 'hasLoan', 'joinedOn', 'daysSinceJoinedOn', 'dueOn']) expect(differencesOf(name), name).toEqual([]);
  });

  test('漏了什么，为什么漏', () => {
    expect(compared.scores.map((s) => [s.kind, s.candidates, s.matched, s.different, s.extra, s.reference])).toEqual([
      ['class', 5, 3, 0, 2, 4], ['subclass', 2, 1, 1, 1, 3], ['property', 9, 5, 3, 4, 6], ['relation', 2, 1, 0, 1, 2], ['inverse', 2, 1, 0, 1, 1], ['derived', 2, 2, 1, 0, 3],
    ]);
    expect(compared.scores.flatMap((s) => s.missed.map((m) => [m.kind, m.name, m.reason]))).toEqual([
      ['class', 'Fine', '库里没有 fine 这张表'],
      ['subclass', 'Book', 'item.item_type 里没有出现过这个取值'], ['subclass', 'Atlas', 'item.item_type 里没有出现过这个取值'],
      ['property', 'remark', 'loan 里没有 remark 这一列'], ['property', 'fined', '库里没有 fine 这张表'],
      ['derived', 'monthsJoined', '同一列只给一种换算，customer.joined_on 已经对上了办卡日期、办卡天数'],
    ]);
    expect(compared.values).toEqual({
      reference: 3, found: 2, missed: [{ property: 'state', code: 'lost', label: '状态 lost', reason: '数据里没有出现过' }], extra: [{ at: 'loan.state', code: 'paused' }],
    });
  });

  test('没有外键、没有当成分类、取值没有列出来的，各有各的原因', () => {
    const kept: Partial<Record<TableCandidate['kind'], string>> = { relation: 'loan.customer_id', inverse: 'loan.customer_id' };
    const plain = candidates.filter((c) => kept[c.kind] === undefined && c.kind !== 'subclass')
      .map((c): TableCandidate => (c.name === 'state' ? column('state', 'Loan', 'loan.state', 'xsd:string', true, { withheld: '有 12 种取值，超过 10 种' }) : c));
    const { scores, values, inOntology } = compareTables([...plain, column('customerId', 'Loan', 'loan.customer_id'), column('itemType', 'Item', 'item.item_type')], [], library);
    const reasonOf = (name: string) => scores.flatMap((s) => s.missed).find((m) => m.name === name)?.reason;
    expect([reasonOf('borrowed'), reasonOf('Atlas'), reasonOf('loanOf')]).toEqual(['loan.customer_id 没有指向客户的外键', 'item.item_type 没有当成分类的列', undefined]);
    expect(inOntology.get('property:loan.customer_id')).toMatchObject({ name: 'loanOf', differences: ['本体里是关系，指向客户'] });
    expect(inOntology.get('property:loan.state')!.differences).toEqual(['取值：本体里限定了 open、closed、lost，没有抽到，有 12 种取值，超过 10 种']);
    expect(values.missed.map((m) => m.reason)).toEqual(Array(3).fill('有 12 种取值，超过 10 种'));
  });

  test('整个本体，两路都给不出来的说得出原因', () => {
    const rules = compareRules([], { functions: [], campaigns: [], segments: [], policies: [] }, library.vocabulary);
    const coverage = coverageOf(library.vocabulary, compared, rules);
    expect([coverage.terms, coverage.tables, coverage.rules]).toEqual([22, 13, 0]);
    expect(Object.fromEntries(coverage.uncovered.map((u) => [u.name, u.reason]))).toEqual({
      Book: 'item.item_type 里没有出现过这个取值', Atlas: 'item.item_type 里没有出现过这个取值', Fine: '库里没有 fine 这张表', Campaign: '活动怎么分类由人定，写在 ontology/ 里，业务表里没有',
      monthsJoined: expect.stringMatching(/^同一列只给一种换算/), remark: 'loan 里没有 remark 这一列', fined: '库里没有 fine 这张表', suitableFor: '是口径推出来的结论，不是数据', contactableFor: '是口径推出来的结论，不是数据',
    });
    expect(beyondReach(library)).toEqual({ labels: 25, synonyms: 0, comments: 0, units: 0, ranges: 1 });
  });
});

describe('口径能不能用', () => {
  const usable = usabilityOf(candidates, compared.inOntology, library, (name) => (name === 'level' ? ['Gift'] : []));
  const statusOf = (name: string) => usable.get(idOf(name));

  test('本体里有的：有人用的写明是谁，没有人用的说能写', () => {
    expect(statusOf('level')).toEqual({ status: 'used', by: ['Gift'] });
    for (const name of ['Customer', 'joinedOn', 'daysSinceJoinedOn', 'Loan', 'loanCustomer', 'hasLoan', 'itemId', 'state', 'Item', 'Novel']) expect(statusOf(name), name).toEqual({ status: 'usable' });
  });

  test('本体里没有的：从客户走得到就能写，还缺哪一条关系说得出来', () => {
    expect(statusOf('title')).toEqual({ status: 'after_adoption', needs: [] }); // 借过 → 借的什么，本来就有
    // 一张全新的表：类、关系、从客户出发的方向，加上写在条件里的那个属性，缺一不可。指向客户的关系，口径从客户那一头写
    const whole = ['Visit', 'visitCustomer', 'hasVisit', 'door'];
    for (const name of whole) {
      const status = statusOf(name);
      if (status?.status !== 'after_adoption') throw new Error(`${name}：${status?.status}`);
      expect(status.needs.toSorted(), name).toEqual(whole.filter((other) => other !== name).sort());
    }
  });

  test('写不了的说得出为什么', () => {
    expect(statusOf('scannedAt')).toEqual({ status: 'blocked', reason: '口径里没有带时刻的类型' });
    expect([statusOf('Shelf'), statusOf('floor')]).toEqual(Array(2).fill({ status: 'blocked', reason: '从客户出发走不到Shelf' }));
    expect(statusOf('Gold')).toMatchObject({ status: 'blocked', reason: expect.stringContaining('不是具名客群') }); // 编译器说的
  });

  test('一条条件单独编译，和写在口径里一样检查', () => {
    expect(compileCondition(holds('TimeDeposit'), semantics)).toMatchObject({ kind: 'exists', link: { name: 'holds' } });
  });
  test('引用客群、指定活动的，也编译得了', () => {
    const { segments } = parseRules(files);
    expect(compileCondition({ is_not_a: 'PayrollCustomer' }, semantics, segments)).toMatchObject({ kind: 'member', negated: true, segment: { name: 'PayrollCustomer' }, definition: { kind: 'all' } });
    const answered: Condition = { exists: { link: 'hasAnswer', where: { all: [{ path: 'answerAbout', op: '=', value: 'PensionWeek' }] } } };
    expect(compileCondition(answered, semantics)).toMatchObject({ kind: 'exists', where: { items: [{ kind: 'about', campaign: 'PensionWeek', label: '养老理财体验周' }] } });
  });
  test.each<[string, Condition, RegExp]>([
    ['名字不在本体里', { path: 'nothing', op: '=', value: 1 }, /nothing/],
    ['取值超出范围', { path: 'riskLevel', op: '=', value: 9 }, /最小是 1，最大是 5/],
    ['类型不对', { path: 'marketingOptOut', op: '=', value: 3 }, /要写true 或 false/],
  ])('%s，编译器拒绝', (_what, condition, message) => {
    expect(() => compileCondition(condition, semantics)).toThrow(RuleProblems);
    expect(() => compileCondition(condition, semantics)).toThrow(message);
  });
});

describe('报告', () => {
  const rules = parseRules(files);
  const fromRules = extractRules(rules);
  const byRules = compareRules(fromRules, rules, semantics.vocabulary);
  const usable = usabilityOf(candidates, compared.inOntology, library, () => []);
  const extraction: Extraction = {
    release: 7, asOf: '2026-12-28', datasetAsOf: '2026-12-01',
    tables: {
      candidates: candidates.map((c) => ({ ...c, definition: `${c.name} 的定义`, ontology: compared.inOntology.get(c.id)!, rules: usable.get(c.id)! })), skipped, scores: compared.scores, values: compared.values,
    },
    rules: { candidates: fromRules.map((c) => ({ ...c, definition: '甲|乙', ontology: byRules.inOntology.get(c.id)!, rules: { status: 'usable' }, reach: [{ params: {}, customers: 1234 }] })), scores: byRules.scores },
    coverage: coverageOf(library.vocabulary, compared, byRules), beyond: beyondReach(library),
  };
  const report = reportOf(extraction);

  test('同样的输入写出来一个字不差，没有时间', () => {
    expect(reportOf(structuredClone(extraction))).toBe(report);
    expect(report).not.toMatch(/\d{1,2}:\d{2}/);
  });

  test('汇总在最前，漏的、多的、不同的都在，有一部分必然对上的也说明白', () => {
    const titles = [...report.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    expect(titles).toEqual(['汇总', '多抽的', '漏抽的', '定义不同的', '两路都给不出来的', '全部候选：表结构', '全部候选：现有口径', '没有抽的列']);
    expect(report).toContain('| 表结构 | 合计 | 22 | 13 | 5 | 9 | 19 | 6 |');
    expect(report).toContain('| 现有口径 | 合计 | 13 | 11 | 1 | 2 | 19 | 8 |');
    expect(report).toContain('对上的 4 个客群和 7 个函数，口径里本来就在引用');
    expect(report).toContain('| 下级类 | 画册 `Atlas` | item.item_type 里没有出现过这个取值 |');
    expect(report).toContain('| 取值 | 状态 lost `state` = `lost` | 数据里没有出现过 |');
    expect(report).toContain('有 1 条关系在表里没有外键');
  });

  test('每一行的格子一样多，文字里的竖线不会把格子切开', () => {
    for (const block of report.split('\n\n').filter((b) => b.startsWith('|'))) {
      const widths = block.trim().split('\n').map((row) => row.replaceAll('\\|', '').split('|').length);
      expect(new Set(widths).size, block.slice(0, 40)).toBe(1);
    }
    expect(report).toContain('甲\\|乙');
  });
});
