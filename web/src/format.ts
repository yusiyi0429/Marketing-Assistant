const numbers = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
/** 和证据里的写法一样：80,000 元。 */
export const yuan = (amount: number): string => `${numbers.format(amount)} 元`;

/** 2026-11 写成 11 月。 */
export const monthOf = (month: string): string => `${Number(month.slice(5))} 月`;

/** 通话时长：02:41。 */
export const clock = (seconds: number): string => [Math.floor(seconds / 60), seconds % 60].map((n) => String(n).padStart(2, '0')).join(':');
