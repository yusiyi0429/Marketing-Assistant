// 把一段话切成好照着念的样子：一句一行，必须披露语标出来。

/** must 的一段是必须披露语，要照原文念。 */
export type Run = { text: string; must: boolean };

/** 找出话里的必须披露语。和出口检查同一个标准：逐字在场，最后的标点不算。跟在后面的标点归它，开头的引号和括号除外。 */
export function runsOf(text: string, disclosures: (string | null)[]): Run[] {
  const bare = disclosures.flatMap((d) => d?.replace(/\p{P}$/u, '') || []);
  const runs: Run[] = [];
  let rest = text;
  while (rest !== '') {
    const [first] = bare.map((d) => ({ at: rest.indexOf(d), length: d.length })).filter(({ at }) => at >= 0)
      .sort((a, b) => a.at - b.at || b.length - a.length);
    if (first === undefined) return [...runs, { text: rest, must: false }];
    const { at, length } = first;
    const end = at + length + /^[\p{P}--[\p{Ps}\p{Pi}]]*/v.exec(rest.slice(at + length))![0].length;
    if (at > 0) runs.push({ text: rest.slice(0, at), must: false });
    runs.push({ text: rest.slice(at, end), must: true });
    rest = rest.slice(end);
  }
  return runs;
}

/** 切成分句，标点跟着前面的走。数字里的逗号和冒号是半角的，不会被切开。 */
export const clausesOf = (text: string): string[] => text.match(/[^，；：]*[，；：]+|[^，；：]+$/g) ?? [];

/** 一句一行。披露语单独一行，自己有几句的不拆开。 */
export const linesOf = (text: string, disclosures: (string | null)[]): Run[] =>
  runsOf(text, disclosures).flatMap(({ text: part, must }) => (must ? [part] : part.match(/[^。！？\n]*[。！？\n]+[”’」』）]*|[^。！？\n]+$/g) ?? [])
    .flatMap((piece) => (piece.trim() === '' ? [] : { text: piece.trim(), must })));
