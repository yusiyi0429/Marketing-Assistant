// 两份文字逐行对齐，发布页说改了第几行、画前后对照都用它。服务和页面共用，不引用别的。

export type Mark = 'same' | 'gone' | 'come';

/** 照最长的公共部分对齐：两边都有的，原来有、后来没有的，后来才有的。先后照文字里的。 */
export function aligned<T extends { text: string }>(before: T[], after: T[]): { mark: Mark; line: T }[] {
  const same = Array.from({ length: before.length + 1 }, () => new Array<number>(after.length + 1).fill(0));
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      same[i]![j] = before[i]!.text === after[j]!.text ? same[i + 1]![j + 1]! + 1 : Math.max(same[i + 1]![j]!, same[i]![j + 1]!);
    }
  }
  const lines: { mark: Mark; line: T }[] = [];
  let [i, j] = [0, 0];
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i]!.text === after[j]!.text) {
      lines.push({ mark: 'same', line: after[j]! });
      [i, j] = [i + 1, j + 1];
    } else if (j === after.length || (i < before.length && same[i + 1]![j]! >= same[i]![j + 1]!)) lines.push({ mark: 'gone', line: before[i++]! });
    else lines.push({ mark: 'come', line: after[j++]! });
  }
  return lines;
}
