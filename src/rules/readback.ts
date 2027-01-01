// 中文回读：把条件树说成中文。用词取自本体的标签和单位，由程序拼出来，不经过大模型。
import type { ClassTerm, Derivation, EnumTerm, PropertyTerm } from '../semantic/vocabulary.ts';
import type { Scalar } from './schema.ts';
import type { Compare, Compared, Exists, Aggregated, Node } from './tree.ts';

const QUANTITY = { '>=': '不低于', '>': '高于', '<': '低于', '<=': '不高于', '=': '为', '!=': '不为' } as const;
const COUNT = { ...QUANTITY, '>=': '不少于', '>': '多于', '<': '少于', '<=': '不多于' } as const;
const DATE = { ...QUANTITY, '>=': '不早于', '>': '晚于', '<': '早于', '<=': '不晚于' } as const;
export const FUNCTIONS = { sum: '合计', avg: '平均', min: '最小', max: '最大' } as const;

const numbers = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
export const formatNumber = (n: number): string => numbers.format(n);
/** 数字和汉字之间空一格，和活动文档的写法一致。 */
export const spaced = (text: string): string => text.replace(/(\d)(?=\p{Script=Han})|(\p{Script=Han})(?=\d)/gu, '$1$2 ');

/** “距到期天数”说的是到期这件事。 */
export const eventOf = (property: PropertyTerm): string => property.label.replace(/^距(.+)天数$/, '$1');

export function readback(node: Node, codes: EnumTerm[]): string {
  switch (node.kind) {
    case 'all':
    case 'any': {
      // “且”里面套“或”、“或”里面套“且”，要用括号分清
      const mixed = (n: Node) => (n.kind === 'all' || n.kind === 'any') && n.kind !== node.kind && n.items.length > 1;
      return node.items.map((n) => (mixed(n) ? `（${readback(n, codes)}）` : readback(n, codes))).join(node.kind === 'all' ? '，且' : '，或');
    }
    case 'compare': return compare(node, codes);
    case 'class': return `${node.property.label}为${node.class.label}`;
    case 'about': return `对${node.label ?? '这个活动'}`;
    case 'member': return `${node.negated ? '不' : ''}属于${node.segment.label}（${readback(node.definition, codes)}）`;
    case 'exists': return exists(node, codes);
    case 'aggregate': return aggregate(node, codes);
  }
}

/** “不低于 55 周岁”“在 0 至 30 天之间”。数字前后空一格，和活动文档的写法一致。 */
function comparison({ op, value }: Compared, unit: string | null, words: Record<keyof typeof QUANTITY, string>, show: (v: Scalar) => string): string {
  const list = Array.isArray(value) ? value : [value];
  const spaced = typeof list[0] === 'number' || /^\d/.test(show(list[0]!));
  const [gap, tail] = [spaced ? ' ' : '', unit === null ? '' : ` ${unit}`];
  switch (op) {
    case 'between': return `在${gap}${show(list[0]!)} 至 ${show(list[1]!)}${tail}之间`;
    case 'not_between': return `${words['<']}${gap}${show(list[0]!)}${tail}或${words['>']}${gap}${show(list[1]!)}${tail}`;
    case 'in':
    case 'not_in': return `${op === 'in' ? '' : '不'}是${gap}${list.map(show).join('、')}${tail}${list.length > 1 ? '之一' : ''}`;
    default: return `${words[op]}${gap}${show(list[0]!)}${tail}`;
  }
}

function compare(node: Compare, codes: EnumTerm[]): string {
  const { property, value } = node;
  if (typeof value === 'boolean') return `${value ? '' : '未'}${property.label}`;
  return property.label + comparison(node, property.unit, property.range === 'xsd:date' ? DATE : QUANTITY, (v) => labelOf(property, v, codes));
}

export const labelOf = (property: PropertyTerm, value: Scalar, codes: EnumTerm[]): string =>
  typeof value === 'number' ? formatNumber(value) : (codes.find((e) => e.property === property.name && e.code === value)?.label ?? String(value));

/** 离基准日多远，例如“48 天前”“12 天后”“上月”。n 是折算后的数，不能是周岁。 */
export function awayFrom(by: Exclude<Derivation, 'yearsSince'>, n: number): string {
  if (by === 'monthsSince') return n === 0 ? '本月' : n === 1 ? '上月' : n > 0 ? `${n} 个月前` : `${-n} 个月后`;
  const ahead = by === 'daysUntil' ? n : -n;
  return ahead === 0 ? '今天' : ahead > 0 ? `${ahead} 天后` : `${-ahead} 天前`;
}

/** 相对基准日的时间窗，例如“近 30 天内”。常用的几种有专门的说法，其余返回 null，按普通属性说。 */
export function timeWindow({ property, op, value }: Compare): string | null {
  const by = property.derived?.by;
  if (by === 'daysSince' && op === '<') return `近 ${value} 天内`;
  if (by === 'daysSince' && op === '<=') return `近 ${(value as number) + 1} 天内`;
  if (by === 'monthsSince' && op === '=' && value === 1) return '上月';
  if (by === 'monthsSince' && op === 'between' && (value as number[])[0] === 1) return `近 ${(value as number[])[1]} 个整月`;
  return null;
}

/** 关联记录怎么称呼：时间窗在最前，限定语在名称之前。例如 近 30 天内 / 0 至 30 天内到期的 / 定期存款。 */
function describe(where: Node, record: ClassTerm, codes: EnumTerm[]): { window: string; modifiers: string; name: string | null } {
  let window = '';
  let name: string | null = null;
  const modifiers: string[] = [];
  for (const n of where.kind === 'all' ? where.items : [where]) {
    const spoken = n.kind === 'compare' ? timeWindow(n) : null;
    if (spoken !== null && window === '') window = spoken;
    else if (n.kind === 'class' && n.property.recordName && name === null) name = n.property.recordName.replace('{}', n.class.label);
    else if (n.kind === 'compare' && (n.op === '=' || n.op === 'in') && n.property.recordName && name === null) {
      name = n.property.recordName.replace('{}', [n.value].flat().map((v) => labelOf(n.property, v, codes)).join('或'));
    } else if (n.kind === 'compare' && n.property.derived?.by === 'daysUntil' && n.op === 'between') {
      // “距到期天数在 0 至 30 天之间”说成“0 至 30 天内到期”
      const [from, to] = n.value as number[];
      modifiers.push(`${from} 至 ${to} 天内${eventOf(n.property)}`);
    } else if (n.kind === 'exists' && !n.negated && n.link.recordName && name === null) {
      // “所持产品是信用卡白金卡的持有记录”说成“信用卡白金卡”
      const { window: when, modifiers: which, name: called } = describe(n.where, n.record, codes);
      name = n.link.recordName.replace('{}', `${when}${which}${called ?? n.record.label}`);
    } else modifiers.push(n.kind === 'any' ? `（${readback(n, codes)}）` : readback(n, codes));
  }
  return { window, modifiers: modifiers.length > 0 ? `${modifiers.join('且')}的` : '', name };
}

function exists({ link, record, where, negated }: Exists, codes: EnumTerm[]): string {
  const { window, modifiers, name } = describe(where, record, codes);
  // 一个月只有一条记录，“上月有月日均资产不低于 …… 的月资产记录”说的就是上月的月日均资产
  if (window === '上月' && modifiers !== '' && name === null && !negated) return `${window}的${modifiers.slice(0, -1)}`;
  const noun = `${modifiers}${name ?? record.label}`;
  // 从记录出发的属性（所持产品、持有人）本身是名词
  if (link.inverseOf === null) return `${window}${link.label}${negated ? '不' : ''}是${noun}`;
  // “有触达记录”去掉“触达记录”剩“有”，“持有”没有可去的，照旧
  const verb = [record.label, ...record.synonyms].reduce((label, word) => label.replace(word, ''), link.label);
  const spoken = negated ? (verb === '有' ? '没有' : `未${verb}`) : verb;
  return `${window}${spoken}${/^\d/.test(noun) ? ' ' : ''}${noun}`;
}

function aggregate(node: Aggregated, codes: EnumTerm[]): string {
  const { window, modifiers, name } = describe(node.where, node.record, codes);
  if (node.fn === 'count') return `${window}${modifiers}${name ?? node.record.label}${comparison(node, node.record.unit, COUNT, (v) => formatNumber(v as number))}`;
  const property = node.property!;
  const owner = `${window}${modifiers}${name ?? ''}`;
  const subject = `${owner}${owner === '' || owner.endsWith('的') ? '' : '的'}${property.label}`;
  if (property.range === 'xsd:date') return `${subject}${node.fn === 'min' ? '最早' : '最晚'}${comparison(node, null, DATE, String)}`;
  return `${subject}${FUNCTIONS[node.fn]}${comparison(node, property.unit, QUANTITY, (v) => labelOf(property, v, codes))}`;
}
