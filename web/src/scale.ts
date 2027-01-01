// 两张图怎么折算：客户来问的时间轴，首页的到期刻度。
const MARKS = [[0, '今天'], [30, '1 个月'], [90, '3 个月'], [180, '半年'], [365, '1 年'], [730, '2 年'], [1095, '3 年'], [1825, '5 年']] as const;
/** 三年里碰上闰日是 1,096 天，也还是 3 年。 */
const THREE_YEARS = 1096;

/** at 是往后几天在离左边百分之几的地方。 */
export type Scale = { ticks: { name: string; at: number }[]; at: (days: number) => number };
/** 一格一样宽，格子里按天数折算。furthest 是合适的产品里最久的到期日，过了 3 年的多一格 5 年，更久的顶到头。要用的那天落在 3 年或以后也多一格，不然赶不上的和它一起顶在头上，看着像刚好赶上。 */
export function scaleOf(furthest: number, needed: number | null = null): Scale {
  const marks = furthest > THREE_YEARS || (needed !== null && needed >= 1095) ? MARKS : MARKS.slice(0, -1);
  const share = 100 / (marks.length - 1);
  const at = (days: number) => {
    const i = marks.findIndex(([day]) => day >= days);
    if (i <= 0) return i === 0 ? 0 : 100;
    const [from, to] = [marks[i - 1]![0], marks[i]![0]];
    return share * (i - 1 + (days - from) / (to - from));
  };
  return { ticks: marks.map(([, name], i) => ({ name, at: share * i })), at };
}

/** 首页上一笔钱画多大的方块：面积和金额成正比，太小的看得见，太大的不出格。 */
export const sideOf = (amount: number): number => Math.min(28, Math.max(5, Math.round(4.28 * Math.sqrt(amount / 10_000))));
