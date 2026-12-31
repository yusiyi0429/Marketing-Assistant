// 看护起不来引擎时隔多久再试。起停本身在集成测试里。
import { expect, test } from 'vitest';
import { retryAfter } from '../../src/engine/keeper.ts';

test('越等越久，最多两分钟', () => {
  expect([1, 2, 3, 4, 5, 6, 50].map(retryAfter)).toEqual([5_000, 10_000, 20_000, 40_000, 80_000, 120_000, 120_000]);
});
