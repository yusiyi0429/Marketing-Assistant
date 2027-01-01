// 把条件树写成 SPARQL。每种写法对应实施计划第 8.2 节的一行，都有对账用例（test/integration/forms.test.ts）。
import { DATA_NS } from '../config.ts';
import type { PropertyTerm } from '../semantic/vocabulary.ts';
import { fold, isReversed, type Test } from './fold.ts';
import type { Scalar } from './schema.ts';
import { hasZero, type Aggregated, type Compare, type Compared, type Exists, type Node, type Records, type Tallied } from './tree.ts';

/** 证据查询的模板里，客户号的占位符。 */
export const CUSTOMER_ID = '{customer_id}';
export const CUSTOMER_IRI = `<${DATA_NS}customer/${CUSTOMER_ID}>`;
/** 名单和名单排法的查询里，工号的占位符。 */
export const MANAGER_ID = '{manager_id}';
export const MANAGER_IRI = `<${DATA_NS}manager/${MANAGER_ID}>`;

/**
 * 一条查询用一个，变量编号在一条查询里不重复。
 * among 是只看哪些客户，不写就是全部。它写进每个从客户出发的子查询：只写在最外面，数据库会先把全部客户都汇总一遍，最后才挑。
 */
export function renderer(asOf: string, among = '') {
  let count = 0;

  const variable = (subject: string, property: PropertyTerm) => {
    const base = property.derived?.from ?? property.name;
    return subject === '?c' ? `?${base}` : `${subject}_${base}`;
  };
  const value = (subject: string, property: PropertyTerm) => `${subject} :${property.derived?.from ?? property.name} ${variable(subject, property)}`;
  /** 要用到的属性，前面已经取过就不再取。 */
  const also = (pattern: string, subject: string, property: PropertyTerm) =>
    pattern.includes(`${value(subject, property)} .`) ? pattern : `${pattern} ${value(subject, property)} .`;

  function literal(v: Scalar, property: PropertyTerm | null): string {
    if (typeof v !== 'string') return String(v);
    return property?.derived || property?.range === 'xsd:date' ? `"${v}"^^xsd:date` : JSON.stringify(v);
  }
  function filter(test: Test, on: string, property: PropertyTerm | null): string {
    if ('all' in test) return test.all.map((t) => filter(t, on, property)).join(' && ');
    if ('any' in test) return `(${test.any.map((t) => filter(t, on, property)).join(' || ')})`;
    if (Array.isArray(test.value)) return `${on} ${test.op === 'in' ? 'IN' : 'NOT IN'} (${test.value.map((v) => literal(v, property)).join(', ')})`;
    return `${on} ${test.op} ${literal(test.value, property)}`;
  }
  /** 对一个可能没有值的变量的判断。没有值时，比较的结果是错误，FILTER 当作不满足。 */
  function judge(c: Compared, on: string, property: PropertyTerm | null): string {
    const test = filter(fold(property?.derived ?? null, c.op, c.value, asOf), on, property);
    return c.missing === 'pass' ? `(!BOUND(${on}) || ${test})` : test;
  }

  /** 一批关联记录：怎么从 subject 找到它们，连同 where 里的条件。从客户出发的方向换成有绑定的那个方向。 */
  function records({ link, record, where }: Records, subject: string): { variable: string; pattern: string } {
    const own = `?${record.name[0]!.toLowerCase()}${record.name.slice(1)}${++count}`;
    const triple = link.inverseOf ? `${own} :${link.inverseOf} ${subject}` : `${subject} :${link.name} ${own}`;
    return { variable: own, pattern: `${triple} . ${clause(where, own)}` };
  }
  const existence = (node: Exists, subject: string) => `${node.negated ? 'NOT ' : ''}EXISTS { ${records(node, subject).pattern} }`;

  /** 聚合：有记录的对象各一行，算出来的值在 result 里。 */
  function tally(node: Tallied, subject: string): { select: string; result: string } {
    const { variable: own, pattern } = records(node, subject);
    const result = `?${node.fn}${++count}`;
    const [operand, body] = node.property ? [variable(own, node.property), also(pattern, own, node.property)] : [own, pattern];
    return { select: `SELECT ${subject} (${functionOf(node)}(${operand}) AS ${result}) WHERE { ${among}${body} } GROUP BY ${subject}`, result };
  }
  /** 取数的部分，和对结果的判断。没有记录时计数和合计记 0，平均、最小、最大没有值。 */
  function aggregation(node: Aggregated, subject: string): { select: string; test: string } {
    const { select, result } = tally(node, subject);
    return { select, test: hasZero(node) ? judge(node, `COALESCE(${result}, 0)`, null) : judge(node, result, node.property) };
  }

  /** 必须满足的一条，写成 WHERE 里的一段。 */
  function clause(node: Node, subject: string): string {
    switch (node.kind) {
      case 'all': return node.items.map((n) => clause(n, subject)).join(' ');
      case 'any':
        // 客户这一层的“或”，每一支各写一个子查询再合起来。合写成一个 FILTER 的话，有两支都要查关联记录时，Ontop 5.5.0 会圈错人。
        // where 里的不能拆：一条记录同时满足两支，计数和合计会把它算两遍
        if (subject === '?c') return node.items.map((n) => `{ SELECT ?c WHERE { ?c a :Customer . ${among}${clause(n, subject)} } }`).join(' UNION ');
        break;
      case 'compare':
        if (node.missing === 'fail') return `${value(subject, node.property)} . FILTER(${judge(node, variable(subject, node.property), node.property)})`;
        break;
      case 'class': return `${value(subject, node.property)} . ${variable(subject, node.property)} a :${node.class.name} .`;
      case 'about': return `${subject} :${node.property.name} :${node.campaign} .`;
      case 'member': return node.negated ? `FILTER NOT EXISTS { ${subject} a :${node.segment.name} }` : `${subject} a :${node.segment.name} .`;
      case 'exists':
        // 客群写成规则时自带一层去重，在这里展开也要套上。不套的话，旁边有平均资产时，PostgreSQL 会选到跑几分钟的执行计划。
        // 直接写的 not_exists 不能也套：照规则圈人会从 2 秒变成 4 分钟（实施计划第 8.2 节）
        if (node.negated && node.fromSegment) return `FILTER NOT EXISTS { SELECT DISTINCT ${subject} WHERE { ${among}${records(node, subject).pattern} } }`;
        return `FILTER ${existence(node, subject)}`;
      case 'aggregate': {
        const { select, test } = aggregation(node, subject);
        return `${hasZero(node) || node.missing === 'pass' ? 'OPTIONAL ' : ''}{ ${select} } FILTER(${test})`;
      }
    }
    // where 里的“或”，以及缺数据也算满足的比较：取值的部分都是可选的
    const optional = new Set<string>();
    const test = expression(node, subject, optional);
    return [...optional, `FILTER(${test})`].join(' ');
  }

  /** where 里“或”的一支，写成 FILTER 里的表达式。要用的属性放进 optional，取不到值只影响自己这一支。 */
  function expression(node: Node, subject: string, optional: Set<string>): string {
    switch (node.kind) {
      case 'all':
      case 'any': return `(${node.items.map((n) => expression(n, subject, optional)).join(node.kind === 'all' ? ' && ' : ' || ')})`;
      case 'compare':
        optional.add(`OPTIONAL { ${value(subject, node.property)} }`);
        return `(${judge(node, variable(subject, node.property), node.property)})`;
      case 'class':
      case 'about': return `EXISTS { ${clause(node, subject)} }`;
      default: throw new Error(`where 里不该有 ${node.kind}`); // 关联记录身上不能再写关联、聚合和客群
    }
  }

  // ---------- 证据：取一位客户的实际值 ----------

  /** 客户自己的一个属性。 */
  const fact = ({ property }: Compare) => ({ column: variable('?c', property).slice(1), pattern: `OPTIONAL { ${value('?c', property)} }` });

  /** 满足 where 的关联记录有几条，另外可以对其中一个属性求一个值。客户的 IRI 直接写进子查询，不分组，总是恰好一行。 */
  function found(node: Records, measure?: { fn: string; property: PropertyTerm }): { count: string; measure: string; pattern: string } {
    const { variable: own, pattern } = records(node, CUSTOMER_IRI);
    const n = ++count;
    const [operand, body] = measure ? [variable(own, measure.property), also(pattern, own, measure.property)] : [own, pattern];
    const extra = measure ? ` (${measure.fn}(${operand}) AS ?value${n})` : '';
    return {
      count: `count${n}`,
      measure: `value${n}`,
      pattern: `{ SELECT (COUNT(${operand}) AS ?count${n})${extra} WHERE { ${body} } }`,
    };
  }

  return { clause, tally, fact, found };
}

/** 天数是日期越晚越小，所以天数的最小值对应日期的最大值。 */
export function functionOf({ fn, property }: Tallied): string {
  if (property && isReversed(property) && fn === 'min') return 'MAX';
  if (property && isReversed(property) && fn === 'max') return 'MIN';
  return fn.toUpperCase();
}
