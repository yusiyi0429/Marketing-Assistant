// 要写进文件的几行里，变了的是哪几个字，一共几行。
import type { WritePlan } from '../../../src/api.ts';

/** 两行里不一样的那几个字。数字不拆开，500000 改成 600000，划掉的是整个数。 */
export function changedIn(before: string, after: string): { head: string; gone: string; come: string; tail: string } {
  const [old, now] = [before, after].map((text): string[] => text.match(/\d[\d,.]*|\D/g) ?? []) as [string[], string[]];
  const most = Math.min(old.length, now.length);
  let head = 0;
  while (head < most && old[head] === now[head]) head++;
  let tail = 0;
  while (tail < most - head && old.at(-1 - tail) === now.at(-1 - tail)) tail++;
  return { head: old.slice(0, head).join(''), gone: old.slice(head, old.length - tail).join(''), come: now.slice(head, now.length - tail).join(''), tail: old.slice(old.length - tail).join('') };
}

/** 一共会写几行。 */
export const linesIn = (files: WritePlan['files']): number => files.flatMap((f) => f.hunks).reduce((sum, h) => sum + Math.max(h.removed.length, h.added.length), 0);
