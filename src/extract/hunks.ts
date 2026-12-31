// 一个文件改了哪几处，给人看的。
import type { WritePlan } from '../api.ts';
import { aligned } from '../line-diff.ts';

/** 连着的几行算一处。line 是改完的文件里从第几行起，从 1 数起。 */
export function hunksOf(before: string, after: string): WritePlan['files'][number]['hunks'] {
  const linesOf = (text: string) => (text === '' ? [] : text.replace(/\n$/, '').split('\n').map((line) => ({ text: line })));
  const hunks: WritePlan['files'][number]['hunks'] = [];
  let [line, isOpen] = [1, false];
  for (const { mark, line: { text } } of aligned(linesOf(before), linesOf(after))) {
    if (mark !== 'same' && !isOpen) hunks.push({ line, removed: [], added: [] });
    isOpen = mark !== 'same';
    if (mark === 'gone') hunks.at(-1)!.removed.push(text);
    else line++;
    if (mark === 'come') hunks.at(-1)!.added.push(text);
  }
  return hunks;
}
