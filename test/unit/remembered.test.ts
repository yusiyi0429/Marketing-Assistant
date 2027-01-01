import { expect, test } from 'vitest';
import { remembered } from '../../src/platform/remembered.ts';

test('key 没有变只算一次，同时来问的等同一次；变了重算', async () => {
  const kept = remembered<number>();
  let times = 0;
  const work = async () => ++times;
  expect(kept.known('a')).toBeNull();
  const both = [kept.ask('a', work), kept.ask('a', work)];
  expect(kept.known('a')).toBeNull(); // 还在算
  expect(await Promise.all(both)).toEqual([1, 1]);
  expect([kept.known('a'), await kept.ask('a', work), kept.known('b')]).toEqual([1, 1, null]);
  expect([await kept.ask('b', work), kept.known('b'), kept.known('a')]).toEqual([2, 2, null]);
});

test('没算成的不留着，下一次重新算', async () => {
  const kept = remembered<number>();
  await expect(kept.ask('a', () => Promise.reject(new Error('连不上')))).rejects.toThrow('连不上');
  expect(kept.known('a')).toBeNull();
  expect(await kept.ask('a', async () => 7)).toBe(7);
});

test('算到一半 key 变了：先问的拿到它那一份，存着的是新的', async () => {
  const kept = remembered<string>();
  const { promise, resolve } = Promise.withResolvers<string>();
  const old = kept.ask('a', () => promise);
  expect(await kept.ask('b', async () => '新的')).toBe('新的');
  resolve('旧的');
  expect(await old).toBe('旧的');
  expect([kept.known('a'), kept.known('b')]).toEqual([null, '新的']);
});
