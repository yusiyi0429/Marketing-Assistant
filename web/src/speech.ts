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

/** 停在披露语前面的半句话。“需要提醒您，”是带出披露语的，跟着披露语走，别的补上句号。 */
function closed(text: string): string[] {
  if (/[。！？”’」』）]$/.test(text)) return [text];
  const clauses = clausesOf(text);
  const rest = (/提醒|说明|告知|告诉|声明/.test(clauses.at(-1)!) ? clauses.slice(0, -1) : clauses).join('');
  return rest === '' ? [] : [rest.replace(/\p{P}+$/u, '') + '。'];
}
/** 话术分成三处放：要讲的，一句一行；必须披露语不在里面，另外照念；ask 是最后那句问话，挨着客户的答复。 */
export function scriptOf(text: string, disclosure: string | null): { lines: string[]; ask: string | null } {
  const all = linesOf(text, [disclosure]);
  const lines = all.flatMap((line, i) => (line.must ? [] : all[i + 1]?.must ? closed(line.text) : [line.text]));
  return lines.at(-1)?.endsWith('？') ? { lines: lines.slice(0, -1), ask: lines.at(-1)! } : { lines, ask: null };
}

/** 一句一行。披露语单独一行，自己有几句的不拆开。 */
export const linesOf = (text: string, disclosures: (string | null)[]): Run[] =>
  runsOf(text, disclosures).flatMap(({ text: part, must }) => (must ? [part] : part.match(/[^。！？\n]*[。！？\n]+[”’」』）]*|[^。！？\n]+$/g) ?? [])
    .flatMap((piece) => (piece.trim() === '' ? [] : { text: piece.trim(), must })));
