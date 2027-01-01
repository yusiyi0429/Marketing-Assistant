// 编译后的条件树：名字已经换成本体里的条目，排除条件已经取反，value_from 已经换成常量。
// 和基准日无关，折算成日期是 fold.ts 的事。
import type { ClassTerm, PropertyTerm } from '../semantic/vocabulary.ts';
import type { Aggregate, Op, Scalar } from './schema.ts';

export type NodeOp = Op | 'not_between' | 'not_in';

export type Compared = {
  op: NodeOp;
  value: Scalar | Scalar[];
  /**
   * 取不到值时怎么算。口径里写的条件都是 fail（缺数据不推），只有“不属于某客群”内联之后才会出现 pass。
   * 计数和合计总有值，一直是 fail。
   */
  missing: 'fail' | 'pass';
};
/** 从当前对象出发的一批关联记录。 */
export type Records = { link: PropertyTerm; record: ClassTerm; where: Node };

export type Compare = { kind: 'compare'; property: PropertyTerm } & Compared;
/** 一批关联记录算成一个数：几条、合计、平均。 */
export type Tallied = { fn: Aggregate; /** count 没有。 */ property: PropertyTerm | null } & Records;
export type Aggregated = { kind: 'aggregate' } & Tallied & Compared;
export type Exists = { kind: 'exists'; negated: boolean; /** 从“不属于某客群”展开来的，写成 SPARQL 时和直接写的 not_exists 不同。 */ fromSegment?: true } & Records;

export type Node =
  | { kind: 'all' | 'any'; items: Node[] }
  | Compare
  | { kind: 'class'; property: PropertyTerm; class: ClassTerm }
  /** 记录说的是哪个活动，例如对它的答复。label 是口径里指定的那个活动的名称，空的就是正在判断的那一个。 */
  | { kind: 'about'; property: PropertyTerm; campaign: string; label: string | null }
  | { kind: 'member'; negated: boolean; segment: ClassTerm; definition: Node }
  | Exists
  | Aggregated;

/** 都要满足的几条，“且”里面套着的“且”也拆开。 */
export const conjuncts = (node: Node): Node[] => (node.kind === 'all' ? node.items.flatMap(conjuncts) : [node]);

/** 没有记录时按 0 算的聚合。平均、最小、最大没有记录时没有值。 */
export const hasZero = (node: Tallied): boolean => node.fn === 'count' || node.fn === 'sum';

const OPPOSITE: Record<NodeOp, NodeOp> = {
  '=': '!=', '!=': '=', '<': '>=', '>=': '<', '>': '<=', '<=': '>', between: 'not_between', not_between: 'between', in: 'not_in', not_in: 'in',
};

/**
 * 取反。keepMissing 决定缺数据的客户落在哪边：
 * 排除条件取反成准入条件时，缺数据仍然不满足；“不属于某客群”是补集，缺数据的客户不属于客群，所以算满足。
 */
function invert(node: Node, keepMissing: boolean): Node {
  switch (node.kind) {
    case 'all':
    case 'any':
      return { kind: node.kind === 'all' ? 'any' : 'all', items: node.items.map((n) => invert(n, keepMissing)) };
    case 'compare':
    case 'aggregate': {
      const alwaysHasValue = node.kind === 'aggregate' && hasZero(node);
      const missing = keepMissing || alwaysHasValue ? node.missing : node.missing === 'fail' ? 'pass' : 'fail';
      // 布尔值只有两个，写成“= false”比“!= true”好读
      if (typeof node.value === 'boolean') return { ...node, value: !node.value, missing };
      return { ...node, op: OPPOSITE[node.op], missing };
    }
    case 'exists':
      return { ...node, negated: !node.negated, ...(keepMissing ? {} : { fromSegment: true as const }) };
    case 'member':
      return { ...node, negated: !node.negated };
    case 'class':
    case 'about':
      // 客户身上没有能写进条件的、指向别的对象的单值属性，这两种条件只会出现在 where 里，而 where 从不取反
      throw new Error(`还不支持把 ${node.property.name}（${node.property.label}）上的条件取反`);
  }
}

export const negate = (node: Node): Node => invert(node, true);

/** 把引用的客群换成客群自己的定义。独立查询和证据查询不依赖规则，用的是这个样子。 */
export function inline(node: Node): Node {
  switch (node.kind) {
    case 'all':
    case 'any':
      return { kind: node.kind, items: node.items.map(inline) };
    case 'member':
      return inline(node.negated ? invert(node.definition, false) : node.definition);
    default:
      return node; // 客群只能用在客户这一层，where 里没有
  }
}
