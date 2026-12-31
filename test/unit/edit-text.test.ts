// 改已有的定义：只换要改的那一处，别的字一个都不动。对着手写的本体，每一条都改一遍。不起进程，不碰磁盘。
import { describe, expect, test } from 'vitest';
import type { TermFields } from '../../src/api.ts';
import { readTerm, replaced, rewriteTerm, textOf } from '../../src/extract/edit-text.ts';
import { readStatements } from '../../src/extract/ontology-text.ts';
import { readTree } from '../fixtures.ts';

const files = readTree('ontology');
const [BANK, SHAPES] = ['ontology/bank.ttl', 'ontology/shapes.ttl'];
const names = readStatements(files[BANK]!).map((s) => s.name).filter((name) => readTerm(files, name) !== null);

/** 改几项，得到改完的文件。 */
const change = (name: string, own: Partial<TermFields>, before = files) => rewriteTerm(before, name, { ...readTerm(before, name)!, ...own }).reduce(replaced, before);
const line = (name: string, after: Record<string, string>) => textOf(after, BANK, name);

test('类、属性、关系、客群和取值都改得了，注解属性改不了', () => {
  expect(names).toEqual(expect.arrayContaining(['Customer', 'amount', 'holds', 'AffluentCustomer', 'PhoneChannel', 'daysToMaturity']));
  expect(names).not.toContain('productDisclosure');
  expect(readTerm(files, 'riskLevel')).toEqual({
    label: '风险等级', synonyms: ['风险承受能力', '风险测评等级'], comment: '1 级最保守，5 级最激进。没有做过测评的客户为空。', unit: '级', limits: { required: false, range: { min: 1, max: 5 } },
  });
  expect(readTerm(files, 'daysToMaturity')).toEqual({ label: '距到期天数', synonyms: [], comment: null, unit: '天', derivation: 'daysUntil' });
  expect(readTerm(files, 'AffluentCustomer')).not.toHaveProperty('parent');
  expect(readTerm(files, 'TimeDeposit')).toMatchObject({ parent: 'Product' });
  expect(readTerm(files, 'PhoneChannel')).toEqual({ label: '电话', synonyms: ['电话外呼', '外呼'], comment: null });
});

describe('每一条都改一遍', () => {
  const next = { label: '新的 "名字"；.#', synonyms: ['甲 ; rdfs:label "x"', '乙\\'], comment: '说明 # 里有井号 .' };

  test.each(names)('%s 改完读得回来，去掉再加上也读得回来，别的句子不动', (name) => {
    const was = readTerm(files, name)!;
    const all = { ...was, ...next, ...('unit' in was && { unit: '个' }), ...(was.limits && { limits: { required: !was.limits.required, range: was.limits.range && { min: 2, max: null } } }) };
    const after = change(name, all);
    expect(readTerm(after, name)).toEqual(all);
    const bare = change(name, { synonyms: [], comment: null, ...('unit' in was && { unit: null }) }, after);
    expect(readTerm(bare, name)).toMatchObject({ synonyms: [], comment: null });
    expect(readTerm(change(name, was, bare), name)).toEqual(was);
    const others = (text: string) => readStatements(text).filter((s) => s.name !== name).map((s) => text.split('\n').slice(s.start, s.end + 1).join('\n'));
    expect(others(after[BANK]!)).toEqual(others(files[BANK]!));
    // 只改中文名，那一句别处逐字相同
    const [before, renamed] = [line(name, files)!, line(name, change(name, { label: '改名' }))!];
    expect(renamed).toBe(before.replace(`rdfs:label ${JSON.stringify(was.label)}`, 'rdfs:label "改名"'));
  });
});

test('没有变就没有要改的', () => {
  for (const name of names) expect(rewriteTerm(files, name, readTerm(files, name)!)).toEqual([]);
});

test('上级和换算换得了，原来没有上级的加在类型后面', () => {
  expect(line('TimeDeposit', change('TimeDeposit', { parent: 'CreditCard' }))).toBe(line('TimeDeposit', files)!.replace('rdfs:subClassOf :Product', 'rdfs:subClassOf :CreditCard'));
  expect(line('Customer', change('Customer', { parent: 'Product' }))).toMatch(/^:Customer +a owl:Class ; rdfs:subClassOf :Product ;/);
  expect(line('daysToMaturity', change('daysToMaturity', { derivation: 'daysSince' }))).toBe(line('daysToMaturity', files)!.replace('"daysUntil"', '"daysSince"'));
});

test('限制写在 shapes.ttl 里那个属性的方括号里', () => {
  const limits = (own: TermFields['limits']) => textOf(change('riskLevel', { limits: own }), SHAPES, 'Customer.riskLevel');
  expect(limits({ required: true, range: { min: 1, max: 5 } })).toBe('[ sh:path :riskLevel ; sh:minCount 1 ;       sh:minInclusive 1 ; sh:maxInclusive 5 ]');
  expect(limits({ required: false, range: { min: null, max: 4 } })).toBe('[ sh:path :riskLevel ; sh:maxInclusive 4 ]');
  expect(limits({ required: false, range: { min: null, max: null } })).toBe('[ sh:path :riskLevel ]');
  // 三张表里都有的写法，只改自己那个类的
  const after = change('outcome', { limits: { required: false, range: null } });
  expect(textOf(after, SHAPES, 'Answer.answer')).toBe(textOf(files, SHAPES, 'Answer.answer'));
  expect(textOf(after, SHAPES, 'Feedback.outcome')).toContain('sh:in ( "accepted"');
});
