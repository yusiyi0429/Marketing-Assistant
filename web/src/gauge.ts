// 从条件的文字里读出门槛，画得出这位客户离它多远。条件怎么写见 src/rules/readback.ts，实际值见 src/engine/evidence.ts。
import type { Condition } from '../../src/api.ts';
import { rounded, wan } from './format.ts';

/** gates 是门槛，“30 至 59 周岁”有两道。top 是尺子的最右边，从 0 量起。 */
export type Gauge = { gates: number[]; gate: string; value: number; shown: string; top: number };

const N = String.raw`([\d,]+(?:\.\d+)?)`;
const numberOf = (text: string) => Number(text.replaceAll(',', ''));
const WORDS = { 不低于: 'least', 不少于: 'least', 高于: 'over', 多于: 'over', 低于: 'under', 少于: 'under', 不高于: 'most', 不多于: 'most' } as const;
const COMPARED = new RegExp(`^(.+?)(${Object.keys(WORDS).sort((a, b) => b.length - a.length).join('|')}) ${N} (\\S+)$`);
const BETWEEN = new RegExp(`^(.+?)在 ${N} 至 ${N} (\\S+)之间$`);
/** 实际值是一个数的：“486,135.01 元”，几个条件并着的前面有名字，“年龄 72 周岁”。 */
const SHOWN = new RegExp(`^(?:\\D+ )?${N} (\\S+)$`);

const amount = (n: number, unit: string) => (unit === '元' ? wan(n) : `${rounded(n)} ${unit}`);
/** “活期存款的持有金额合计”说的是活期存款。年龄看单位就知道。 */
const subjectOf = (text: string) => text.replace(/^(?:近 \d+ (?:天内|个整月的)|上月的)/, '').replace(/(?:的(?:持有|交易)金额合计|合计|平均|天数)$/, '').replace(/^年龄$/, '');
const named = (subject: string, text: string) => (subject === '' ? text : `${subject} ${text}`);

/** 读不出来的、没有满足的是空的。 */
export function gaugeOf({ text, shown, status }: Pick<Condition, 'text' | 'shown' | 'status'>): Gauge | null {
  if (status !== 'met' || shown === null) return null;
  const arms = text.split('，或');
  if (arms.length > 1) { // 有一支满足就算满足，画满足的那一支
    const values = shown.split('；');
    return arms.map((arm, i) => read(arm, values[i] ?? '')).find((arm) => arm !== null) ?? null;
  }
  return read(/（(.+)）$/.exec(text)?.[1] ?? text, shown);
}

function read(text: string, shown: string): Gauge | null {
  const due = /0 至 (\d+) 天内到期/.exec(text), dueIn = /最近一笔(?:今天| (\d+) 天后)到期$/.exec(shown);
  if (due && dueIn) return within(Number(due[1]), Number(dueIn[1] ?? 0), `${due[1]} 天内到期`, dueIn[1] ? `还有 ${dueIn[1]} 天` : '今天到期');
  const recent = /^近 (\d+) 天内有/.exec(text), ago = /最近一笔(?:今天| (\d+) 天前)/.exec(shown);
  if (recent && ago) return within(Number(recent[1]), Number(ago[1] ?? 0), `近 ${recent[1]} 天内`, ago[0]);

  const actual = SHOWN.exec(shown);
  if (actual === null) return null;
  const value = numberOf(actual[1]!), unit = actual[2]!;
  const between = BETWEEN.exec(text);
  if (between?.[4] === unit) {
    const gates = [numberOf(between[2]!), numberOf(between[3]!)];
    return value < gates[0]! || value > gates[1]! ? null : { gates, gate: `${between[2]} 至 ${between[3]} ${unit}`, value, shown: named(subjectOf(between[1]!), amount(value, unit)), top: topOf(unit, gates[1]!, value) };
  }
  const compared = COMPARED.exec(text);
  if (compared?.[4] !== unit) return null;
  const gate = numberOf(compared[3]!), how = WORDS[compared[2] as keyof typeof WORDS];
  if (!{ least: value >= gate, over: value > gate, under: value < gate, most: value <= gate }[how]) return null;
  const word = { least: /[岁天年]$/.test(unit) ? '满' : '门槛', over: '高于', under: '不到', most: '最多' }[how];
  return { gates: [gate], gate: `${word} ${amount(gate, unit)}`, value, shown: named(subjectOf(compared[1]!), amount(value, unit)), top: topOf(unit, gate, value) };
}

/** 门槛是几天以内。 */
const within = (days: number, value: number, gate: string, shown: string): Gauge | null => (value > days ? null : { gates: [days], gate, value, shown, top: days * 1.5 });
/** 年龄量到 100。别的让门槛落在三分之一处，超出很多的才往右撑开。 */
const topOf = (unit: string, gate: number, value: number) => (unit === '周岁' ? Math.max(100, value) : value < gate ? gate * 1.5 : Math.max(gate * 3, value * 1.1));

/** 一个名字写在尺子上哪里，都是百分比：side 是 left 从 at 往右写，right 写到 at 为止。 */
export type Label = { at: number; side: 'left' | 'right' };
/** 尺子至少这么宽，再窄的两个名字分两行写。 */
const NARROWEST = 448;
/** 一个名字占尺子的百分之几：字是 13px，数字大约一半宽。 */
const roomOf = (text: string) => ([...text].reduce((width, c) => width + (c > '\xff' ? 13 : 7.5), 0) / NARROWEST) * 100;
/** 隔得远的写在两道线中间，挨着的各往外写，不叠在一起。 */
export function labelsOf({ gates, gate, value, shown, top }: Gauge): { ticks: number[]; fill: number; gate: Label; value: Label } {
  const at = (n: number) => (n / top) * 100;
  const ticks = gates.map(at), fill = at(value), line = ticks.at(-1)!;
  const [low, high] = [Math.min(line, fill), Math.max(line, fill)];
  const valueFirst = fill < line || gates.length > 1;
  const inside = high - low > roomOf(gate) + roomOf(shown) + 2;
  const first: Label = inside || low < roomOf(valueFirst ? shown : gate) + 1 ? { at: inside ? low : 0, side: 'left' } : { at: low - 1, side: 'right' };
  const second: Label = inside ? { at: high, side: 'right' } : { at: high + 1, side: 'left' };
  return { ticks, fill, ...(valueFirst ? { value: first, gate: second } : { gate: first, value: second }) };
}
