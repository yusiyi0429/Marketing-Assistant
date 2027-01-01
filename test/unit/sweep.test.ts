// 门槛扫描里不查引擎的几步：把客群折成真假、刻度、数人数、文档里的说法。
import { describe, expect, test } from 'vitest';
import { mentionsOf, reword, sayAmount } from '../../src/platform/gate.ts';
import { assume, gridOf, pointsOf, quotesOf } from '../../src/platform/sweep.ts';
import { compileRules } from '../../src/rules/compile.ts';
import { holds } from '../../src/rules/fold.ts';
import { parseRules } from '../../src/rules/load.ts';
import type { Node } from '../../src/rules/tree.ts';
import { readSemantics, readTree } from '../fixtures.ts';

const MONEY = { phrase: '月日均资产平均不低于', value: 500_000, scale: 10_000, unit: '万元' };
const CALLS = { phrase: '接通的电话触达少于', value: 3, scale: 1, unit: '次' };

describe('把一个客群当成人人都在，或者没有人在', () => {
  const leaf = (name: string) => ({ kind: 'exists', negated: false, link: { name } }) as unknown as Node;
  const member = (name: string, definition: Node, negated = false) => ({ kind: 'member', negated, segment: { name }, definition }) as unknown as Node;
  const all = (...items: Node[]): Node => ({ kind: 'all', items });
  const any = (...items: Node[]): Node => ({ kind: 'any', items });
  const [a, b] = [leaf('a'), leaf('b')];
  const [inRich, notRich] = [member('Rich', leaf('assets')), member('Rich', leaf('assets'), true)];

  test('“且”里的真去掉，有一个假就是假；“或”反过来；不属于的反着折', () => {
    expect([assume(all(a, inRich), 'Rich', true), assume(all(a, inRich), 'Rich', false)]).toEqual([a, false]);
    expect([assume(all(a, notRich), 'Rich', true), assume(all(a, notRich), 'Rich', false)]).toEqual([false, a]);
    expect([assume(any(a, inRich), 'Rich', true), assume(any(a, inRich), 'Rich', false)]).toEqual([true, a]);
    expect([assume(any(a, b, notRich), 'Rich', true), assume(any(a, b, notRich), 'Rich', false)]).toEqual([any(a, b), true]);
    expect([assume(all(inRich), 'Rich', true), assume(all(a, b), 'Rich', true)]).toEqual([true, all(a, b)]);
  });

  test('别的客群没有用到它的，照规则认；用到它的，展开了再折', () => {
    const payroll = member('Payroll', a);
    expect(assume(all(payroll, inRich), 'Rich', true)).toBe(payroll);
    const vip = member('Vip', any(inRich, a));
    expect([assume(vip, 'Rich', true), assume(vip, 'Rich', false)]).toEqual([true, a]);
    const notVip = member('Vip', any(inRich, a), true);
    expect([assume(notVip, 'Rich', true), assume(notVip, 'Rich', false)]).toEqual([false, { ...a, negated: true, fromSegment: true }]);
  });

  test('套几层，每一种情形都和一位一位判断的相同', () => {
    /** 一位客户：在不在 Rich 里，a、b 满不满足。 */
    const meets = (node: Node | boolean, facts: Record<string, boolean>): boolean => {
      if (typeof node === 'boolean') return node;
      switch (node.kind) {
        case 'all': return node.items.every((n) => meets(n, facts));
        case 'any': return node.items.some((n) => meets(n, facts));
        case 'member': return (node.segment.name === 'Rich' ? facts.rich! : meets(node.definition, facts)) !== node.negated;
        case 'exists': return facts[node.link.name]! !== node.negated;
        default: throw new Error(node.kind);
      }
    };
    const both = member('Both', all(a, notRich));
    const trees = [
      all(a, any(b, inRich)), any(all(a, inRich), all(b, notRich)), all(any(inRich, notRich), a), any(all(inRich, notRich), b), all(both, b), any(member('Both', all(a, notRich), true), b), any(all(any(inRich, a), b), notRich),
    ];
    for (const [i, tree] of trees.entries()) for (let bits = 0; bits < 8; bits++) {
      const facts = { a: (bits & 1) > 0, b: (bits & 2) > 0, rich: (bits & 4) > 0 };
      expect(meets(assume(tree, 'Rich', facts.rich), facts), `第 ${i} 棵 ${JSON.stringify(facts)}`).toBe(meets(tree, facts));
    }
  });
});

describe('刻度', () => {
  test('50 万是 20 万到 120 万，一根柱子 5 万，中间每 1 万一个点', () => {
    const { step, gates } = gridOf(500_000, false);
    expect([step, gates[0], gates[1], gates.at(-1), gates.length]).toEqual([50_000, 200_000, 210_000, 1_200_000, 101]);
  });

  test.each([[500_000, false], [600_000, false], [635_000, false], [632_000, false], [8_000, false], [1_234.56, false], [0.3, false], [3, true], [1, true], [10, true], [17, true], [75, true], [200, true], [250_000, true]])(
    '现在的门槛 %d 在点上，点的间隔相同，一根柱子是间隔的整数倍', (value, isWhole) => {
      const { step, gates } = gridOf(value, isWhole);
      expect(gates).toContain(value);
      const every = gates[1]! - gates[0]!;
      for (const [i, gate] of gates.entries()) expect(gate).toBeCloseTo(gates[0]! + i * every, 6);
      expect(step / every).toBeCloseTo(Math.round(step / every), 9);
      expect(Math.round(step / every)).toBeGreaterThanOrEqual(1);
      expect(Number(step.toExponential().split('e')[0])).toBeOneOf([1, 2, 5]);
      expect(gates.every((gate) => gate > 0)).toBe(true);
      expect(gates.length).toBeLessThanOrEqual(1_300);
      if (isWhole) expect([Number.isInteger(step), gates.every(Number.isInteger)]).toEqual([true, true]);
    });

  test('次数从 1 起，一次一个点', () => {
    expect(gridOf(3, true)).toEqual({ step: 1, gates: Array.from({ length: 24 }, (_, i) => i + 1) });
  });
});

test.each(['>=', '>', '<=', '<'] as const)('%s：每个门槛的人数，和一位一位数的相同', (op) => {
  const values = new Map([['1', 10], ['2', 20], ['3', 20], ['4', 30], ['5', 0], ['6', 45.5]]);
  // 7 没有这个数，不会在客群里
  const lists = [{ inside: ['1', '2', '4', '6'], outside: [] }, { inside: ['1', '3'], outside: ['2', '3', '5', '7'] }, { inside: [], outside: ['4', '7'] }];
  const gates = [0, 10, 15, 20, 30, 40, 45.5, 50];
  const isIn = (id: string, gate: number) => values.has(id) && holds({ op, value: gate }, values.get(id)!);
  expect(pointsOf(op, gates, values, lists)).toEqual(gates.map((gate) => ({
    value: gate, count: [...values.keys()].filter((id) => isIn(id, gate)).length,
    contactable: lists.map(({ inside, outside }) => ['1', '2', '3', '4', '5', '6', '7'].filter((id) => (isIn(id, gate) ? inside : outside).includes(id)).length),
  })));
});

describe('文字里的门槛', () => {
  test('一万元以上说几万元，不四舍五入', () => {
    expect([500_000, 634_999, 12_000_000, 8_000].map((value) => sayAmount(value, MONEY))).toEqual(['50 万元', '63.4999 万元', '1,200 万元', '8,000 元']);
    expect(sayAmount(4, CALLS)).toBe('4 次');
  });

  test('“150 万元”里的“50 万元”不算，空格写不写都认', () => {
    const count = (text: string) => mentionsOf(text, MONEY).length;
    expect(['不低于 50 万元', '不低于50万元。', '150 万元', '2.50 万元', '1,50 万元', '50 元', '50 万元到 150 万元', '50 万元，50 万元'].map(count)).toEqual([1, 1, 0, 0, 0, 0, 1, 2]);
  });

  test('正好说到一次才换', () => {
    expect(reword('平均不低于 50 万元。', MONEY, 600_000)).toBe('平均不低于 60 万元。');
    expect(reword('平均不低于 50 万元。', MONEY, 8_000)).toBe('平均不低于 8,000 元。');
    expect([reword('平均不低于 40 万元。', MONEY, 600_000), reword('50 万元以上，不到 50 万元的不算', MONEY, 600_000)]).toEqual([null, null]);
  });

  test('活动口径里引用这个客群的那一条，只取说到这个数的那一小句', () => {
    const files = readTree('ontology', 'rules', 'functions');
    const compiled = compileRules(parseRules(files), readSemantics());
    expect(quotesOf(compiled, 'AffluentCustomer', MONEY)).toEqual([
      { campaign: 'AffluentWealthInvite', label: '财富客户专属理财', text: '平均达到 50 万元及以上' }, { campaign: 'PlatinumUpgrade', label: '白金卡升级', text: '平均不低于 50 万元' },
    ]);
    expect(quotesOf(compiled, 'AffluentCustomer', { ...MONEY, value: 600_000 })).toEqual([]);
    expect(quotesOf(compiled, 'PayrollCustomer', MONEY)).toEqual([]);
  });
});
