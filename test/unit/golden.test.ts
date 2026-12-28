import { describe, expect, test } from 'vitest';
import { goldenCustomers } from '../../src/synth/golden.ts';
import { ORACLE } from '../oracle.ts';

const customers = goldenCustomers('2026-12-28');

describe('黄金客户', () => {
  test('客户号不重复，从 900000001 起', () => {
    const ids = customers.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Math.min(...ids)).toBe(900_000_001);
  });

  test.each(Object.keys(ORACLE))('%s 有适合、资格不满足、被策略挡掉三种客户', (campaign) => {
    const outcomes = customers.filter((c) => c.focus?.campaign === campaign).map((c) => c.focus!.outcome);
    expect(outcomes.sort()).toEqual(['blocked', 'ineligible', 'suitable']);
  });

  test('为某个活动构造的客户，适合名单里有没有这个活动与预期的结果相符', () => {
    for (const c of customers) {
      if (c.focus) expect(c.suitable.includes(c.focus.campaign), `${c.id} ${c.note}`).toBe(c.focus.outcome === 'suitable');
    }
  });
});
