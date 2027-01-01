// 客群的门槛：顶层的条件里只有一条汇总和一个数比大小，挪这个数就能改圈到谁。怎么认，怎么说，别处的文字里怎么提到它。
import { parse } from 'yaml';
import type { Gate } from '../api.ts';
import { topLevel } from '../rules/generate.ts';
import { formatNumber, readback } from '../rules/readback.ts';
import type { Group, Path } from '../rules/schema.ts';
import type { Aggregated, Node } from '../rules/tree.ts';
import type { EnumTerm } from '../semantic/vocabulary.ts';

const ORDERS = ['>=', '>', '<=', '<'] as const;
export type Order = (typeof ORDERS)[number];
export type Gated = Aggregated & { op: Order; value: number };

const isCompared = (node: Node): node is Gated => node.kind === 'aggregate' && ORDERS.some((op) => op === node.op) && typeof node.value === 'number';

/** rest 是别的条件。换算过的属性取回来的是日期，不是能挪的数。 */
export function gateIn(definition: Node): { node: Gated; rest: Node[] } | null {
  const conditions = topLevel(definition);
  const [node, ...others] = conditions.filter(isCompared);
  if (!node || others.length > 0 || node.value <= 0 || node.property?.derived) return null;
  return { node, rest: conditions.filter((n) => n !== node) };
}

/** 只会是整数的：几条，和整数属性的合计、最小、最大。 */
export const isWhole = ({ fn, property }: Gated): boolean => fn === 'count' || (fn !== 'avg' && property!.range === 'xsd:integer');

/** 一万元以上说成几万元。unit 是本体里的单位。 */
const unitFor = (value: number, unit: string | null) => (unit === '元' && value >= 10_000 ? { scale: 10_000, unit: '万元' } : { scale: 1, unit: unit ?? '' });

export function gateOf(definition: Node, codes: EnumTerm[]): Gate | null {
  const found = gateIn(definition);
  if (!found) return null;
  const { node, node: { value, property, record } } = found;
  const { unit } = property ?? record;
  const number = `${formatNumber(value)}${unit === null ? '' : ` ${unit}`}`; // 回读的话以它结尾
  return { phrase: readback(node, codes).slice(0, -number.length).trimEnd(), value, ...unitFor(value, unit) };
}

/** 那个数在口径文件的哪里。编译不改条件的先后。 */
export function pathOfGate(text: string, definition: Node): Path {
  const { node } = gateIn(definition)!;
  const index = topLevel(definition).indexOf(node);
  const written = (parse(text) as { when: Extract<Group, { all: unknown }> }).when.all[index]!;
  return ['when', 'all', index, ...('function' in written ? [] : [node.fn]), 'value'];
}

/** 不四舍五入：写进说明的要和口径里的是同一个数。 */
const exact = new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 });
/** 这个数照这个门槛的单位怎么说，例如“50 万元”“3 次”。 */
export function sayAmount(value: number, gate: Gate): string {
  const { scale, unit } = unitFor(value, gate.scale === 1 ? gate.unit : '元');
  return `${exact.format(value / scale)}${unit === '' ? '' : ` ${unit}`}`;
}

/** 文字里说到这个门槛的每一处。前面还连着数字的是别的数，例如“150 万元”里的“50 万元”。 */
export const mentionsOf = (text: string, gate: Gate): RegExpExecArray[] =>
  [...text.matchAll(new RegExp(`(?<![\\d.]|\\d,)${sayAmount(gate.value, gate).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(' ', '\\s*')}`, 'g'))];

/** 换成新的数。没有说到，或者说到不止一次的，不知道该换哪一处，返回空。 */
export function reword(text: string, gate: Gate, value: number): string | null {
  const [found, ...others] = mentionsOf(text, gate);
  return found && others.length === 0 ? `${text.slice(0, found.index)}${sayAmount(value, gate)}${text.slice(found.index + found[0].length)}` : null;
}
