import { describe, expect, test } from 'vitest';
import { rank, type InquiryContext, type OutreachContext, type RankContext } from '../../src/engine/rank.ts';

const campaign = (name: string, priority: number, exclusiveGroup: string | null = null, apartFrom: string[] = []) => ({ campaign: name, label: name, priority, exclusiveGroup, apartFrom });
const summary = (names: ReturnType<typeof campaign>[], topN: number, context: RankContext | null = null) => {
  const { chosen, suppressed } = rank(names, topN, context);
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

describe('看名额、约定和这次谈话', () => {
  const plain: OutreachContext = { campaign: null, quota_full: [], appointment_only: false, answered: [] };
  // S 和 W 不能同一通讲，G1、G2 同组
  const all = [campaign('W', 90, 'g', ['S']), campaign('G', 80, 'g'), campaign('S', 70, null, ['W']), campaign('C', 60), campaign('D', 50)];

  test('不能同一通讲的，和排在前面的比', () => {
    expect(summary(all, 3, plain)).toEqual([['W', 'C', 'D'], ['G exclusive_group W', 'S not_alongside W']]);
    // 以前的推荐没有记这些，不看
    expect(summary(all, 3, null)).toEqual([['W', 'S', 'C'], ['G exclusive_group W', 'D top_n null']]);
  });
  test('从哪个活动的名单来，它排第一，占住自己的互斥组', () => {
    expect(summary(all, 3, { ...plain, campaign: 'G' })).toEqual([['G', 'S', 'C'], ['W exclusive_group G', 'D top_n null']]);
    expect(summary(all, 1, { ...plain, campaign: 'D' })).toEqual([['D'], ['W top_n null', 'G exclusive_group W', 'S top_n null', 'C top_n null']]);
  });
  test('被“同一通不讲”去掉的，不占互斥组', () => {
    expect(summary(all, 3, { ...plain, campaign: 'S' })).toEqual([['S', 'G', 'C'], ['W not_alongside S', 'D top_n null']]);
  });
  test('名额用完的去掉，不占互斥组，也不挡别的', () => {
    expect(summary(all, 3, { ...plain, quota_full: ['W'] })).toEqual([['G', 'S', 'C'], ['W quota null', 'D top_n null']]);
    expect(summary(all, 3, { ...plain, campaign: 'W', quota_full: ['W', 'C'] })).toEqual([['G', 'D'], ['W quota null', 'S not_alongside W', 'C quota null']]);
  });
  test('只谈约好的：别的都不推，约的时候没有选活动的一个都不推', () => {
    expect(summary(all, 3, { ...plain, campaign: 'S', appointment_only: true })).toEqual([['S'], ['W appointment_only S', 'G appointment_only S', 'C appointment_only S', 'D appointment_only S']]);
    expect(summary(all.slice(3), 3, { ...plain, appointment_only: true })).toEqual([[], ['C appointment_only null', 'D appointment_only null']]);
  });
  test('这次谈话里答复过的不再推，和它不能同一通讲的还是不推', () => {
    const rest = all.filter((c) => c.campaign !== 'S');
    expect(summary(rest, 3, { ...plain, answered: ['S'] })).toEqual([['G', 'C', 'D'], ['W not_alongside S']]);
    expect(summary(rest, 3, { ...plain, campaign: 'S' })).toEqual([['G', 'C', 'D'], ['W not_alongside S']]);
  });
});

describe('客户来问', () => {
  const plain: InquiryContext = { kind: 'inquiry', opted_out: false, quota_full: [], off_topic: [] };
  const all = [campaign('W', 90, 'g', ['S']), campaign('G', 80, 'g'), campaign('S', 95, null, ['W']), campaign('C', 60), campaign('D', 50)];

  test('适合的全给，照优先级排，不看互斥组和个数', () => {
    expect(summary(all, 1, plain)).toEqual([['S', 'W', 'G', 'C', 'D'], []]);
  });
  test('名额用完的、写着同一通不讲哪类的不给，写明原因，没有挡住它的活动', () => {
    expect(summary(all, 3, { ...plain, quota_full: ['G'], off_topic: ['S'] })).toEqual([['W', 'C', 'D'], ['S not_alongside null', 'G quota null']]);
  });
  test('谢绝营销的一个都不给', () => expect(summary(all, 3, { ...plain, opted_out: true })).toEqual([[], []]));
});
