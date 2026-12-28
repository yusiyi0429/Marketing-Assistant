import { expect, test } from 'vitest';
import { rank } from '../../src/engine/rank.ts';

const campaign = (name: string, priority: number, exclusiveGroup: string | null = null) => ({ campaign: name, label: name, priority, exclusiveGroup });
const summary = (names: ReturnType<typeof campaign>[], topN: number) => {
  const { chosen, suppressed } = rank(names, topN);
  return [chosen.map((c) => c.campaign), suppressed.map((s) => `${s.campaign} ${s.reason} ${s.by}`)];
};

test('优先级大的在前，相同时按名字，和传进来的先后无关', () => {
  const [a, b, c] = [campaign('A', 10), campaign('B', 20), campaign('C', 10)];
  expect(summary([c, a, b], 3)).toEqual([['B', 'A', 'C'], []]);
  expect(summary([a, b, c], 3)).toEqual([['B', 'A', 'C'], []]);
});

test('同一个互斥组只留最前的一个，再取前 N 个', () => {
  const all = [campaign('A', 90, 'g'), campaign('B', 80, 'g'), campaign('C', 70), campaign('D', 60), campaign('E', 50, 'h')];
  expect(summary(all, 3)).toEqual([['A', 'C', 'D'], ['B exclusive_group A', 'E top_n null']]);
  // 组里最前的那个自己没有挤进前 N，组里其余的仍然算被它挡掉
  expect(summary([campaign('X', 95), ...all], 1)).toEqual([['X'], ['A top_n null', 'B exclusive_group A', 'C top_n null', 'D top_n null', 'E top_n null']]);
});

test('没有适合的活动', () => expect(summary([], 3)).toEqual([[], []]));
