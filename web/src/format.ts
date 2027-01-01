import { daysBetween } from '../../src/dates.ts';

const numbers = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
/** 和证据里的写法一样：80,000 元。 */
export const yuan = (amount: number): string => `${numbers.format(amount)} 元`;

const whole = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 });
/** 名单里一眼扫过去的数，不要小数。 */
export const rounded = (n: number): string => whole.format(n);

const tenths = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
/** 一眼看得出多少：48.6 万。不到一万的写元。 */
export const wan = (amount: number): string => (amount >= 10_000 ? `${tenths.format(amount / 10_000)} 万` : `${rounded(amount)} 元`);

/** 2026-11 写成 11 月。 */
export const monthOf = (month: string): string => `${Number(month.slice(5))} 月`;

/** 2026-12-28 写成 12 月 28 日。 */
export const dayOf = (date: string): string => `${Number(date.slice(5, 7))} 月 ${Number(date.slice(8))} 日`;
/** 日子可能隔几年的，把年份写上：2027 年 4 月 23 日。 */
export const fullDayOf = (date: string): string => `${Number(date.slice(0, 4))} 年 ${dayOf(date)}`;
/** 一年以内的不会弄错是哪一年，只写月日。 */
export const nearDayOf = (asOf: string, date: string): string => (daysBetween(asOf, date) <= 366 ? dayOf(date) : fullDayOf(date));
/** 1970 年 1 月 1 日是周四。只算天数，和本机的时区无关。 */
export const weekdayOf = (date: string): string => `周${'四五六日一二三'[daysBetween('1970-01-01', date) % 7]}`;
/** 约在哪天、几点：12 月 31 日 周四 15:00。写上周几，日子算错了一眼看得出来。 */
export const whenOf = ({ date, time }: { date: string; time?: string | null }): string => `${dayOf(date)} ${weekdayOf(date)}${time ? ` ${time}` : ''}`;
/** 动作里填的值，是日期的在后面写上周几。 */
export const withWeekday = (value: string): string => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value} ${weekdayOf(value)}` : value);

/** 谈话时长：02:41。 */
export const clock = (seconds: number): string => [Math.floor(seconds / 60), seconds % 60].map((n) => String(n).padStart(2, '0')).join(':');
