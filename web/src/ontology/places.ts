// 地址：# 后面写着打开的是哪一样。刷新、后退、把地址发给别人，看到的都一样。
import type { Ontology } from '../../../src/api.ts';
import { SITES } from '../places.ts';

export const NAME = SITES[1].name;
/** 口径都从客户出发，见 src/rules/compile.ts。 */
export const SUBJECT = 'Customer';
/** 客户的下级里，写了判定条件的才是客群。别的只有名称，圈不出人。 */
export const isSegment = (c: Ontology['classes'][number]) => c.conditions.length > 0;

export type Group = 'functions' | 'segments' | 'derived' | 'actions';
export const GROUPS: Record<Group, string> = { functions: '汇总', segments: '客群', derived: '换算', actions: '动作' };

/** 四页照一条线的先后：抽出来，进本体，变成函数和动作，再发布。 */
export const PAGES = { extraction: '抽取', ontology: '本体', functions: '函数和动作', releases: '发布' } as const;
export type Page = keyof typeof PAGES;

/**
 * 本体页上的 name 是类、属性、关系、策略、活动的名字，它们在一个命名空间里，不会重。看影响时还有数据表和函数，也不会重。
 * 抽取页上是候选的编号，发布页上是发布号。没有选的是空的。
 */
export type Place = { /** 正在改它。 */ editing?: true } & (
  | { page: 'extraction' | 'releases'; name: string | null }
  | { page: 'ontology'; name: string | null; /** 看的是影响，不是关系。 */ impact?: true }
  | { page: 'functions'; group: Group | null; name: string | null; params: Record<string, number> });

export function placeOf(hash: string): Place {
  const [path = '', query] = hash.replace(/^#?\/?/, '').split('?');
  const [first = '', name = '', last = ''] = path.split('/');
  if (first === 'extraction' || first === 'releases') return { page: first, name: decoded(name) };
  if (first === 'impact') return { page: 'ontology', name: name || null, impact: true };
  if (!Object.hasOwn(GROUPS, first)) return { page: 'ontology', name: first || null, ...(name === 'edit' && { editing: true }) };
  const params = Object.fromEntries([...new URLSearchParams(query)].map(([key, value]) => [key, Number(value)]));
  return { page: 'functions', group: name === '' ? null : first as Group, name: name || null, params, ...(last === 'edit' && { editing: true }) };
}

/** 候选的编号里有冒号和中文，地址里要转一道。转坏了的当作没有选。 */
function decoded(name: string): string | null {
  try {
    return decodeURIComponent(name) || null;
  } catch {
    return null;
  }
}

export const termAt = (name: string): string => `#/${name}`;
/** 改了它会动到哪里。 */
export const impactAt = (name: string | null): string => (name === null ? '#/impact' : `#/impact/${name}`);
/** 没接数据的清单，在地址里占名字的位置。 */
export const UNCONNECTED = 'unconnected';
export const candidateAt = (id: string): string => `#/extraction/${encodeURIComponent(id)}`;
/** 写进文件之前先看的那一页，在地址里占候选编号的位置。候选的编号里都有冒号，撞不上。 */
export const WRITING = 'writing';
/** 还没有提交的改动，在地址里占发布号的位置。 */
export const WORKING = 'working';
export const releaseAt = (id: number | typeof WORKING): string => `#/releases/${id}`;
export function itemAt(group: Group, name: string, params: Record<string, number> = {}): string {
  const query = new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)])).toString();
  return `#/${group}/${name}${query === '' ? '' : `?${query}`}`;
}

/** 去改这一条。target 是英文名，或者函数、客群的文件，见 src/api.ts 的 PendingChange。 */
export const editAt = (target: string, name = target): string =>
  `${target.startsWith('functions/') ? itemAt('functions', name) : target.startsWith('rules/') ? itemAt('segments', name) : termAt(name)}/edit`;

/** 函数的名称里留着参数的位置，例如“近 {days} 天电话触达次数”。列名字的时候写成 N，知道取值的填上。 */
export const nameOf = (label: string, params: Record<string, number> = {}): string => label.replace(/\{(\w+)\}/g, (_, param: string) => String(params[param] ?? 'N'));

/** 代码里的名字换成名称。类、属性、关系、策略、活动、函数、动作，互相都不重名。 */
export const labelIn = ({ classes, properties, relations, functions, policies, campaigns, actions }: Ontology, name: string): string =>
  nameOf([...classes, ...properties, ...relations, ...functions, ...policies, ...campaigns, ...actions].find((x) => x.name === name)?.label ?? name);
