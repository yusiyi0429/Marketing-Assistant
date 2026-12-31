// 日期一律是 'YYYY-MM-DD' 字符串，用整数加减，不经过带时区的 Date 对象。

type Parts = [year: number, month: number, day: number];

const pad = (n: number, width: number) => String(n).padStart(width, '0');
const format = ([y, m, d]: Parts) => `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`;

function parse(date: string): Parts {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new Error(`不是 YYYY-MM-DD 格式的日期：${date}`);
  const parts: Parts = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (format(fromDayNumber(toDayNumber(parts))) !== date) throw new Error(`没有这一天：${date}`);
  return parts;
}

// 公历日期和天序号（1970-01-01 是 0）互换。年从 3 月起算，闰日落在年末，不用单独处理。
function toDayNumber([year, month, day]: Parts): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yearOfEra = y - era * 400;
  const dayOfYear = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const dayOfEra = yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146097 + dayOfEra - 719468;
}

function fromDayNumber(n: number): Parts {
  const z = n + 719468;
  const era = Math.floor(z / 146097);
  const dayOfEra = z - era * 146097;
  const yearOfEra = Math.floor(
    (dayOfEra - Math.floor(dayOfEra / 1460) + Math.floor(dayOfEra / 36524) - Math.floor(dayOfEra / 146096)) / 365,
  );
  const dayOfYear = dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const shifted = Math.floor((5 * dayOfYear + 2) / 153);
  const month = shifted < 10 ? shifted + 3 : shifted - 9;
  const day = dayOfYear - Math.floor((153 * shifted + 2) / 5) + 1;
  return [yearOfEra + era * 400 + (month <= 2 ? 1 : 0), month, day];
}

/** 不是合法日期就抛错，合法就原样返回。 */
export function assertDate(date: string): string {
  parse(date);
  return date;
}

export function addDays(date: string, days: number): string {
  return format(fromDayNumber(toDayNumber(parse(date)) + days));
}

/** 加减整年。2 月 29 日落到平年时取 2 月 28 日。 */
export function addYears(date: string, years: number): string {
  const [y, m, d] = parse(date);
  const year = y + years;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return format([year, m, m === 2 && d === 29 && !leap ? 28 : d]);
}

/** 往后加整月。那个月没有这一天的，取月底。 */
export function addMonths(date: string, months: number): string {
  const last = addDays(firstOfMonth(date, months + 1), -1);
  return `${last.slice(0, 8)}${date.slice(8) < last.slice(8) ? date.slice(8) : last.slice(8)}`;
}

/** 多久，写成 26d、6m、1y。五年期的存款还有几天到期也写得下。 */
export const SPAN = /^(?:\d{1,4}d|\d{1,3}m|\d{1,2}y)$/;
/** 从 date 往后数这么久是哪一天。 */
export function addSpan(date: string, span: string): string {
  if (!SPAN.test(span)) throw new Error(`多久要写成 26d、6m、1y：${span}`);
  const n = parseInt(span, 10);
  return span.endsWith('d') ? addDays(date, n) : addMonths(date, span.endsWith('m') ? n : n * 12);
}

/** 从 from 到 to 过了几天，to 在前时是负数。 */
export const daysBetween = (from: string, to: string): number => toDayNumber(parse(to)) - toDayNumber(parse(from));

/** 从 from 到 to 满几年。2 月 29 日出生的，平年到 3 月 1 日才算满。 */
export function yearsBetween(from: string, to: string): number {
  const [a, b] = [parse(from), parse(to)];
  return b[0] - a[0] - (to.slice(5) < from.slice(5) ? 1 : 0);
}

/** 从 from 所在的月到 to 所在的月隔几个月。 */
export function monthsBetween(from: string, to: string): number {
  const [a, b] = [parse(from), parse(to)];
  return (b[0] - a[0]) * 12 + b[1] - a[1];
}

/** 所在月的 1 日，再加减整月。 */
export function firstOfMonth(date: string, months = 0): string {
  const [y, m] = parse(date);
  const index = y * 12 + (m - 1) + months;
  return format([Math.floor(index / 12), (((index % 12) + 12) % 12) + 1, 1]);
}
