// 采纳以后往文件里加什么：位置和排版照现有的同类，别的字一个都不动。不起进程，不碰磁盘。
import { describe, expect, test } from 'vitest';
import type { Adoption } from '../../src/api.ts';
import { compose, flawOfName, flawsOfFunction, functionOf, obstacle, type Choice, type FunctionRecord } from '../../src/extract/adopt.ts';
import type { CandidateRecord, DocumentRecord } from '../../src/extract/candidate.ts';
import { readMaps } from '../../src/extract/ontology-text.ts';
import { extractRules } from '../../src/extract/rules.ts';
import { hunksOf } from '../../src/extract/hunks.ts';
import { lostQuotes } from '../../src/quality/quotes.ts';
import { compileRules } from '../../src/rules/compile.ts';
import { generate } from '../../src/rules/generate.ts';
import { parseRules } from '../../src/rules/load.ts';
import { readSemantics, readTree } from '../fixtures.ts';

type Files = Record<string, string>;
const [BANK, MAPPING] = ['ontology/bank.ttl', 'ontology/mapping.ttl'];
const tree = readTree('ontology', 'functions', 'rules', 'actions');
/** 从文档采纳来的，上面都写着出处。它们会越来越多，先去掉，加在哪里才不跟着变。 */
const files: Files = { ...tree, [BANK]: tree[BANK]!.replace(/(?:^# campaign_docs\/.*\n)+:[^]*? \.\n/gm, '') };

const fromTables = (own: object) =>
  ({ source: 'tables', id: JSON.stringify(own), name: '', data: { count: 1, unit: '行' }, definition: '', ontology: null, rules: { status: 'usable' }, toTable: null, ...own }) as unknown as CandidateRecord;
const fromDocument = (own: Partial<DocumentRecord>): DocumentRecord =>
  ({ source: 'documents', id: JSON.stringify(own), kind: 'class', label: '', name: null, type: null, of: [], definition: null, places: [], ...own });
const adopted = (content: CandidateRecord, name: string, label: string, rest: Partial<Adoption> = {}): Choice =>
  ({ id: content.id, content, disposal: { status: 'adopted', adoption: { name, label, comment: null, parent: null, ...rest } } });
const merged = (phrase: string, into: string): Choice => ({ id: phrase, content: fromDocument({ kind: 'synonym', label: phrase, of: ['x'] }), disposal: { status: 'merged', into } });

/** 每个文件多了哪几行，去掉了哪几行，加在哪一行后面。 */
function changes(choices: Choice[], before: Files = files) {
  const { files: after, problems } = compose(before, choices);
  expect(problems).toEqual([]);
  return Object.fromEntries(Object.keys(after).filter((file) => after[file] !== before[file]).map((file) => [file, hunksOf(before[file] ?? '', after[file]!).map(({ line, removed, added }) => ({
    after: after[file]!.split('\n')[line - 2]?.split(/\s/)[0], ...(removed.length > 0 && { removed }), added,
  }))]));
}

describe('写进 bank.ttl 和 mapping.ttl', () => {
  test('下级类跟在上级后面，出处写在上面的注释里，换行不会断开', () => {
    const platinum = fromDocument({ label: '白金卡', places: [{ file: 'campaign_docs/platinum_upgrade.md', line: 29, quote: '已经持有白金卡的客户，\n改为介绍现有权益。' }] });
    expect(changes([adopted(platinum, 'PlatinumCard', '白金卡', { parent: 'CreditCard', comment: '信用卡里的一种，叫"白金"。' })])).toEqual({
      [BANK]: [{ after: ':CreditCard', added: [
        '# campaign_docs/platinum_upgrade.md：“已经持有白金卡的客户， 改为介绍现有权益。”',
        ':PlatinumCard       a owl:Class ; rdfs:subClassOf :CreditCard ; rdfs:label "白金卡"@zh ;',
        '    rdfs:comment "信用卡里的一种，叫\\"白金\\"。"@zh .',
      ] }],
    });
  });

  test.each([['CreditCardHolder', 'HighFrequencySpender'], ['NewCustomer', 'NewCustomer'], ['AffluentCustomer', 'AffluentCustomer']])('上级是客群 %s 的，跟在 %s 后面', (parent, last) => {
    const { files: after, problems } = compose(tree, [adopted(fromDocument({ label: '贵宾客户' }), 'VipCustomer', '贵宾客户', { parent })]);
    const [before, added] = after[BANK]!.split(/^(?=:VipCustomer)/m) as [string, string];
    expect([problems, [...before.matchAll(/^:(\w+)/gm)].at(-1)![1]]).toEqual([[], last]);
    expect(added).toMatch(new RegExp(`^:VipCustomer\\s+a owl:Class ; rdfs:subClassOf :${parent} ; rdfs:label "贵宾客户"@zh \\.\n`));
  });

  test('写下的出处，存发布时核对：文档里改没了的、没有这份文档的，说得出是哪一行', () => {
    const PLATINUM = 'campaign_docs/platinum_upgrade.md';
    const platinum = fromDocument({ label: '白金卡', places: [{ file: PLATINUM, line: 29, quote: '已经持有白金卡的客户，\n改为介绍现有权益。' }] });
    const { files: after } = compose(files, [adopted(platinum, 'PlatinumCard', '白金卡', { parent: 'CreditCard' })]);
    const line = after[BANK]!.split('\n').findIndex((l) => l.startsWith('# campaign_docs/')) + 1;
    expect(lostQuotes(after, { [PLATINUM]: '已经持有白金卡的客户，改为介绍现有权益。' })).toEqual([{ file: BANK, line, at: '出处', message: `${PLATINUM} 里找不到这一句：已经持有白金卡的客户， 改为介绍现有权益。` }]);
    expect(lostQuotes(after, { [PLATINUM]: '一、\n已经持有白金卡的客户，\n改为介绍现有权益。' })).toEqual([]);
    expect(lostQuotes(after, {}).map((p) => p.message)).toEqual([`没有 ${PLATINUM} 这份文档`]);
    expect(lostQuotes(files, {})).toEqual([]); // 手写的没有记出处
  });

  test('表里有这一列的属性，声明和绑定都加', () => {
    const recorded = fromTables({ kind: 'property', table: 'feedback', column: 'created_at', type: 'xsd:dateTime' });
    expect(changes([adopted(recorded, 'recordedAt', '记录时间')])).toEqual({
      [BANK]: [{ after: ':declineReason', added: [':recordedAt    a owl:DatatypeProperty ; rdfs:domain :Feedback ; rdfs:range xsd:dateTime ; rdfs:label "记录时间"@zh .'] }],
      [MAPPING]: [{ after: '', added: ['    rr:predicateObjectMap [ rr:predicate :recordedAt ;    rr:objectMap [ rr:column "created_at" ] ] ;'] }],
    });
  });

  test('关系的绑定照对方那张表的主语写', () => {
    const relation = fromTables({ kind: 'relation', table: 'feedback', column: 'told_to', toTable: 'manager' });
    const { [MAPPING]: mapping } = changes([adopted(relation, 'toldTo', '告诉了谁')]);
    expect(mapping!.flatMap((h) => h.added)).toEqual([
      '    rr:predicateObjectMap [ rr:predicate :toldTo ;',
      '        rr:objectMap [ rr:template "https://example.org/bank-marketing/manager/{told_to}" ; rr:termType rr:IRI ] ] ;',
    ]);
  });

  test('反方向和换算，各跟在同类的最后一条后面', () => {
    const inverse = fromTables({ kind: 'inverse', table: 'feedback', column: 'customer_id', relation: 'x' });
    const derived = fromTables({ kind: 'derived', table: 'feedback', column: 'feedback_date', by: 'daysSince', from: 'x' });
    expect(changes([adopted(derived, 'daysSinceFeedback', '距反馈天数'), adopted(inverse, 'hasFeedback', '有活动反馈')])).toEqual({ [BANK]: [
      { after: ':hasAnswer', added: [':hasFeedback     a owl:ObjectProperty ; owl:inverseOf :feedbackOf ; rdfs:domain :Customer ; rdfs:range :Feedback ; rdfs:label "有活动反馈"@zh .'] },
      { after: '', added: [
        ':daysSinceFeedback a owl:DatatypeProperty ; rdfs:domain :Feedback ; rdfs:range xsd:integer ; rdfs:label "距反馈天数"@zh ; :unit "天"@zh ;',
        '    :derivedFrom :feedbackDate ; :derivation "daysSince" .',
      ] },
    ] });
  });

  test('同义词接在已有的后面，没有的写在标签后面', () => {
    expect(changes([merged('大额转入', 'Transaction'), merged('过户日', 'txnDate')])[BANK]!.map((h) => h.added)).toEqual([
      [':Transaction  a owl:Class ; rdfs:label "交易流水"@zh ; skos:altLabel "交易"@zh , "流水"@zh , "大额转入"@zh ; :unit "笔"@zh .'],
      [':txnDate       a owl:DatatypeProperty ; rdfs:domain :Transaction ; rdfs:range xsd:date ;    rdfs:label "交易日期"@zh ; skos:altLabel "过户日"@zh .'],
    ]);
  });

  test('一起采纳的可以互相用，先后不论', () => {
    const [card, fee] = [fromDocument({ label: '白金卡' }), fromDocument({ kind: 'property', label: '年费', type: 'number' })];
    const choices = [merged('白金信用卡', 'PlatinumCard'), adopted(fee, 'annualFee', '年费', { parent: 'PlatinumCard' }), adopted(card, 'PlatinumCard', '白金卡', { parent: 'CreditCard' })];
    const added = changes(choices)[BANK]!.flatMap((h) => h.added);
    expect(added).toContain(':PlatinumCard       a owl:Class ; rdfs:subClassOf :CreditCard ; rdfs:label "白金卡"@zh ; skos:altLabel "白金信用卡"@zh .');
    expect(added.find((line) => line.startsWith(':annualFee'))).toContain('rdfs:domain :PlatinumCard ; rdfs:range xsd:decimal');
    // 少了上级，写不了，说清缺什么
    expect(compose(files, choices.slice(0, 2)).problems).toEqual(expect.arrayContaining([expect.stringContaining('年费（annualFee）：本体里没有 PlatinumCard 这个类')]));
  });
});

test('客群写一份定义和一句声明，活动里原来的写法不动', () => {
  const candidate = extractRules(parseRules(files)).find((c) => c.name === 'HoldsCreditCard')! as unknown as CandidateRecord;
  expect(changes([adopted(candidate, 'CardHolder', '持卡客户', { comment: '持有信用卡。' })])).toEqual({
    [BANK]: [{ after: '', added: [
      ':CardHolder       a owl:Class ; rdfs:subClassOf :Customer ;', '    rdfs:label "持卡客户"@zh ;', '    rdfs:comment "持有信用卡。"@zh ;', '    :definedIn "rules/segments/card_holder.yaml" .',
    ] }],
    'rules/segments/card_holder.yaml': [{ after: undefined, added: [
      'segment: CardHolder', 'version: 1', 'subject: Customer', 'when:', '  all:', '    - exists:', '        link: holds', '        where:', '          all:', '            - {path: ofProduct, is_a: CreditCard}',
    ] }],
  });
});

describe('函数', () => {
  // 拿掉一个函数，三处引用换回现写的汇总，字段的先后和整理过的不一样
  const written = (value: number) => `{count: {link: hasContact, where: {all: [{path: daysSinceContact, op: "<", value: 30}, {path: channel, op: "=", value: phone}, {path: connected, op: "=", value: true}]}, op: ">=", value: ${value}}}`;
  const { 'functions/connected_calls.yaml': _, ...old } = Object.fromEntries(Object.entries(files).map(([file, text]) =>
    [file, text.replace(/\{function: connected_calls, with: \{days: 30\}, op: ">=", value: (\d)\}/, (_all, value) => written(Number(value)))]));
  const candidate = extractRules(parseRules(old as Files)).find((c): c is FunctionRecord & typeof c => c.kind === 'function' && JSON.stringify(c.compute).includes('connected'))! as unknown as FunctionRecord;
  const adoption = { name: 'calls_through', label: '近 {days_since_contact} 天打通的电话', comment: '没有打通的不算', parent: null };

  test('现写的汇总换成引用，后面的注释还在，生成的查询一个字不变', () => {
    const after = changes([{ id: candidate.id, content: candidate, disposal: { status: 'adopted', adoption } }], old as Files);
    expect(Object.keys(after).sort()).toEqual(['functions/calls_through.yaml', 'rules/policies/card_campaign.yaml', 'rules/policies/deposit_campaign.yaml', 'rules/policies/wealth_campaign.yaml']);
    expect(after['rules/policies/deposit_campaign.yaml']!.flatMap((h) => h.added)).toEqual(['    - {function: calls_through, with: {days_since_contact: 30}, op: ">=", value: 3}   # 频控']);
    expect(after['functions/calls_through.yaml']![0]!.added).toEqual([
      'function: calls_through', 'label: 近 {days_since_contact} 天打通的电话', 'description: 没有打通的不算', 'on: Customer',
      'params:', '  days_since_contact: {type: integer, label: 距触达天数, min: 30, max: 30}', 'compute:', '  count:', '    link: hasContact', '    where:', '      all:',
      '        - {path: daysSinceContact, op: "<", value: $days_since_contact}', '        - {path: channel, op: "=", value: phone}', '        - {path: connected, op: "=", value: true}',
    ]);

    const semantics = readSemantics();
    const queries = (from: Files, forRelease: boolean) => generate(compileRules(parseRules(from, { forRelease }), semantics), semantics.vocabulary.enumValues, '2026-12-28').files;
    const adoptedFiles = compose(old as Files, [{ id: candidate.id, content: candidate, disposal: { status: 'adopted', adoption } }]).files;
    expect(queries(adoptedFiles, true)).toEqual(queries(old as Files, false));
  });

  test('标签里漏了参数，采纳时就说', () => {
    expect(flawsOfFunction(functionOf(candidate, { ...adoption, label: '打通的电话' }, old as Files))).toEqual(['要写上 {days_since_contact}，不然看不出算的是哪一段']);
  });
});

describe('采纳不了的', () => {
  const [card, fee] = [fromDocument({ label: '白金卡' }), fromDocument({ kind: 'property', label: '年费', type: 'number' })];
  const code = fromTables({ kind: 'subclass', table: 'product', column: 'product_class', code: 'Gold' });

  test.each([
    [card, 'platinumCard', '大驼峰'], [card, 'Platinum Card', '大驼峰'], [card, '', '没有写英文名'], [fee, 'AnnualFee', '小驼峰'],
    [card, 'CreditCard', '已经有了'], [fee, 'heldBy', '已经有了'], [card, 'PensionWeek', '已经有了'], [code, 'GoldBar', '写 Gold'],
  ])('英文名不行：%#', (content, name, why) => {
    expect(flawOfName(content, name, files)).toContain(why);
  });
  test('英文名可以的', () => {
    expect([flawOfName(card, 'PlatinumCard', files), flawOfName(fee, 'annualFee', files), flawOfName(code, 'Gold', files)]).toEqual([null, null, null]);
  });

  test('整张新表、还没有绑定的表，要人改文件', () => {
    const maps = readMaps(files[MAPPING]!);
    expect(obstacle(fromTables({ kind: 'class', table: 'branch' }), maps)).toContain('整张新表要改文件');
    expect(obstacle(fromTables({ kind: 'property', table: 'branch', column: 'city' }), maps)).toContain('branch 这张表还没有进本体');
    expect(obstacle(code, maps)).toBeNull();
  });
});
