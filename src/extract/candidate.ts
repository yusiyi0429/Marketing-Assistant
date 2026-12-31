// 候选：程序从表结构和口径里抽出来的一条说法，还没有人点头。约定见实施计划第 16 节的 M7。
// 抽取（tables.ts、rules.ts）只写 Candidate，看不到手写的本体；和本体对比（compare.ts）之后才是 Judged。
import type { Condition, FunctionRule } from '../rules/schema.ts';
import type { Derivation } from '../semantic/vocabulary.ts';
import type { Merged } from './documents.ts';

/** 文本列的取值。只有看着像编码的才列出来，别的只说有几种：备注这样的自由文本不能带出库。 */
export type Values = { listed: { code: string; rows: number }[] } | { withheld: string };

/** 数据里有多少。distinct 只有列才有。 */
export type Found = { count: number; unit: string; empty?: number; distinct?: number };

type Common = {
  /** 出处加种类，同一个出处再抽到时认得出来。 */
  id: string;
  /** 默认的英文名，照表名、列名或条件拼的。一次抽取里不重复。 */
  name: string;
};

export type TableCandidate = Common & { source: 'tables'; table: string; data: Found } & (
  | { kind: 'class' }
  | { kind: 'subclass'; column: string; code: string; parent: string }
  | { kind: 'property'; column: string; of: string; type: string; required: boolean; values: Values | null }
  | { kind: 'relation'; column: string; of: string; to: string }
  /** 从客户出发的方向。relation 是它反过来的那条关系。 */
  | { kind: 'inverse'; column: string; to: string; relation: string }
  /** 日期列的换算。basis 说明为什么选这一种。 */
  | { kind: 'derived'; column: string; of: string; from: string; by: Derivation; basis: string }
);

/** 口径里的一处：哪个文件、第几行、哪一条。 */
export type Place = { file: string; line: number | null; at: string; rule: string };

export type RuleCandidate = Common & { source: 'rules'; places: Place[] } & (
  | { kind: 'segment'; when: Condition }
  /** compute 里的数都换成了 $参数。seen 是口径里填过的几组参数。 */
  | { kind: 'function'; compute: FunctionRule['compute']; seen: Record<string, number>[] }
);

export type Candidate = TableCandidate | RuleCandidate;
export type Kind = Candidate['kind'];

/** 没有抽成候选的列，和原因。候选加上它们，正好是全部的列。 */
export type Skipped = { table: string; column: string; reason: string };

/** 本体里有没有。differences 是定义对不上的地方，空的就是一致。 */
export type InOntology = { name: string; label: string; differences: string[] } | null;

/** 口径能不能用。 */
export type InRules =
  /** 已经在用，列出是哪些口径和函数。 */
  | { status: 'used'; by: string[] }
  /** 本体里有，写进口径就能编译，现在没有谁用。 */
  | { status: 'usable' }
  /** 采纳以后能写。needs 是试写的那一条里还用到的别的候选，一起采纳就编译得过。 */
  | { status: 'after_adoption'; needs: string[] }
  | { status: 'blocked'; reason: string };

export type Judged<C extends Candidate = Candidate> = C & {
  /** 给人看的定义，中文。 */
  definition: string;
  ontology: InOntology;
  rules: InRules;
};

/** 客户里有多少人：客群数满足条件的，只有一组空的参数；函数每一组见过的参数各数一次，数至少有一条记录算进去的。 */
export type Reach = { params: Record<string, number>; customers: number };
export type JudgedRule = Judged<RuleCandidate> & { reach: Reach[] };

/** 活动文档来的一条，几遍抽到的已经并在一起，原句也核对过。 */
export type DocumentRecord = {
  source: 'documents'; id: string; kind: Merged['kind']; label: string; name: string | null; type: Merged['type'];
  /** 类的上级，属性和同义词挂在什么上：表名、表名.列名，或者中文名。 */
  of: string[];
  definition: string | null;
  places: { file: string; line: number | null; quote: string }[];
};
/** 存进 app.candidate 的内容。toTable 是关系指向哪张表，别的是空的。 */
export type CandidateRecord = (Judged<TableCandidate> & { toTable: string | null }) | JudgedRule | DocumentRecord;

/** 几个词拼成一个名字，每个词的头一个字母大写。下划线、空格、连字符都算分隔。 */
export const pascal = (...parts: string[]): string =>
  parts.flatMap((part) => part.split(/[^\p{L}\p{N}]+/u)).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join('');

/** 本体里一个属性只能属于一个类，所以名字不能重。short 撞了的都改用 long，改完还撞的，后来的加编号。 */
export function uniqueNames(wanted: { short: string; long: string }[]): string[] {
  const times = new Map<string, number>();
  for (const { short } of wanted) times.set(short, (times.get(short) ?? 0) + 1);
  const taken = new Set<string>();
  return wanted.map(({ short, long }) => {
    const base = times.get(short)! > 1 ? long : short;
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base}${n}`;
    taken.add(name);
    return name;
  });
}
