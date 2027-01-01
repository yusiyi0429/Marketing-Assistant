// 影响图：五列，数据表、类、函数和换算、客群和策略、活动。点一个，往左是它从哪里来，往右是改它会动到的。见实施计划第 12.5 节的“本体”。
// 只算走到哪里、摆在哪里，不管画，见 test/unit/ontology-page.test.ts。
import type { Ontology } from '../../../src/api.ts';
import { sorted, type Point } from './layout.ts';
import { isSegment, nameOf, SUBJECT } from './places.ts';

export type Kind = '数据表' | '类' | '函数' | '换算' | '客群' | '策略' | '活动';
/** count 是空的就是还没有算好，没有这一项的是不数数的。 */
export type Item = { name: string; label: string; kind: Kind; count?: number | null };
/** 一列。几样放在一起的有个小标题，没有的是空的。 */
export type Column = { title: string; groups: { title: string | null; items: Item[] }[] };
type Edge = { from: string; to: string };

export function columnsOf(ontology: Ontology): Column[] {
  const { classes, properties, functions, policies, campaigns, tables, flow } = ontology;
  const { uppers, records, trees, others, below } = sorted(ontology);
  const fed = new Set([...tables.flatMap((t) => t.classes), ...flow.map((e) => e.from)]);
  const items = (names: string[]): Item[] => names.filter((name) => fed.has(name)).map((name) => { const c = classes.find((x) => x.name === name)!; return { name, label: c.label, kind: '类', count: c.count }; });
  const group = (title: string | null, items: Item[]) => (items.length > 0 ? [{ title, items }] : []);
  const plain = (kind: Kind, list: { name: string; label: string }[]): Item[] => list.map(({ name, label }) => ({ name, label: nameOf(label), kind }));
  /** 活动归在最上面一级下面的哪一类。 */
  const sortOf = (cls: string): string => { const c = classes.find((x) => x.name === cls); return c?.parent && classes.find((x) => x.name === c.parent)?.parent ? sortOf(c.parent) : cls; };
  const labelOf = (cls: string) => classes.find((c) => c.name === cls)?.label ?? cls;
  return [
    { title: '数据表', groups: [{ title: null, items: tables.map(({ name }) => ({ name, label: name, kind: '数据表' })) }] },
    { title: '类', groups: [
      ...group(null, items([SUBJECT, ...uppers, ...trees, ...others])),
      ...trees.flatMap((tree) => { const own = items(below(tree).map((b) => b.name)); return group(`${labelOf(tree)}的下级，${classes.find((c) => c.name === own[0]?.name)?.unit}`, own); }),
      ...group('记录', items(records)),
    ] },
    { title: '函数和换算', groups: [
      ...group('函数', plain('函数', functions)),
      ...group('换算', plain('换算', properties.filter((p) => p.derivedFrom !== null && classes.find((c) => c.name === p.of)?.connected))),
    ] },
    { title: '客群和策略', groups: [
      ...group('客群', classes.filter(isSegment).map(({ name, label, count }) => ({ name, label, kind: '客群', count }))),
      ...group('策略', plain('策略', policies)),
    ] },
    { title: '活动，能联系', groups: [...new Set(campaigns.map((c) => sortOf(c.class)))].map((sort) => ({
      title: labelOf(sort).replace(/(?<=.)活动$/, ''),
      items: campaigns.filter((c) => sortOf(c.class) === sort).map(({ name, label, contactable }) => ({ name, label, kind: '活动', count: contactable })),
    })) },
  ];
}

export const edgesOf = ({ tables, flow }: Pick<Ontology, 'tables' | 'flow'>): Edge[] => [...tables.flatMap((t) => t.classes.map((to) => ({ from: t.name, to }))), ...flow];

/** 从这一样往两头走到底：up 是它从哪里来，down 是改它会动到的。 */
export function reach(edges: Edge[], name: string): { up: Set<string>; down: Set<string> } {
  const walk = (next: (at: string) => string[]) => {
    const seen = new Set<string>();
    const todo = [name];
    for (let at = todo.pop(); at !== undefined; at = todo.pop()) for (const to of next(at)) if (!seen.has(to)) { seen.add(to); todo.push(to); }
    return seen;
  };
  return { up: walk((at) => edges.filter((e) => e.to === at).map((e) => e.from)), down: walk((at) => edges.filter((e) => e.from === at).map((e) => e.to)) };
}

export const ROW = 30;
const HEAD = 36;
const TITLE = 22;
const GUTTER = 40;
const MIN_WIDTHS = [118, 150, 168, 154, 182];

/** x 是左边，y 是中间。小标题的 y 是下边。 */
export type Board = {
  width: number; bottoms: number[];
  columns: { title: string; x: number; width: number; titles: { text: string; y: number }[] }[];
  nodes: (Item & { column: number; x: number; y: number; width: number })[];
};
export function boardOf(columns: Column[], width: number): Board {
  const least = MIN_WIDTHS.reduce((a, b) => a + b) + GUTTER * (MIN_WIDTHS.length - 1);
  const spare = Math.floor(Math.max(0, width - least) / MIN_WIDTHS.length);
  const nodes: Board['nodes'] = [];
  const bottoms: number[] = [];
  let x = 0;
  const placed = columns.map(({ title, groups }, column) => {
    const own = { title, x, width: MIN_WIDTHS[column]! + spare, titles: [] as { text: string; y: number }[] };
    let y = HEAD;
    for (const group of groups) {
      if (group.title !== null) own.titles.push({ text: group.title, y: y += TITLE });
      for (const item of group.items) {
        nodes.push({ ...item, column, x, y: y + ROW / 2, width: own.width });
        y += ROW;
      }
    }
    bottoms.push(y);
    x += own.width + GUTTER;
    return own;
  });
  return { width: x - GUTTER, bottoms, columns: placed, nodes };
}

/** after 是会动到的，画得粗黑；别的是来处，画得细。 */
export type Wire = Edge & { after: boolean; points: Point[] };
/** 打开的这一样连着的线。竖着的走两列之间的空当，同一样出来的共用一根；隔着一列的从中间那几列的下面绕过去。 */
export function wiresOf({ nodes, bottoms }: Board, edges: Edge[], name: string): { wires: Wire[]; height: number } {
  const { up, down } = reach(edges, name);
  const at = new Map(nodes.map((n) => [n.name, n]));
  const isAfter = (from: string) => from === name || down.has(from);
  const lit = edges.filter((e) => at.has(e.from) && at.has(e.to) && ((up.has(e.from) && (up.has(e.to) || e.to === name)) || isAfter(e.from)));
  const spans = lit.map((e) => ({ ...e, a: at.get(e.from)!, b: at.get(e.to)! }));

  // 隔着一列的，同一样到同一列共用一道
  const lanes = [...new Set(spans.filter(({ a, b }) => b.column > a.column + 1).map(({ a, b }) => `${a.name}:${b.column}`))];
  const over = spans.filter(({ a, b }) => b.column > a.column + 1).flatMap(({ a, b }) => bottoms.slice(a.column + 1, b.column));
  const laneY = (key: string) => Math.max(...over) + 16 + 10 * lanes.indexOf(key);

  /** 每个空当里有几根竖线，照出来的那一头从上到下排。 */
  const rails = bottoms.map(() => new Map<string, number>());
  const put = (gutter: number, key: string, y: number) => { if (!rails[gutter]!.has(key)) rails[gutter]!.set(key, y); };
  for (const { a, b } of spans) {
    if (a.column === b.column) put(a.column - 1, `in:${a.name}`, a.y);
    else {
      put(a.column, a.name, a.y);
      if (b.column > a.column + 1) put(b.column - 1, `${a.name}:${b.column}`, laneY(`${a.name}:${b.column}`));
    }
  }
  const railX = (gutter: number, key: string) => {
    const keys = [...rails[gutter]!].sort((p, q) => p[1] - q[1]).map(([k]) => k);
    const right = nodes.find((n) => n.column === gutter + 1)!.x;
    return Math.round(right - 10 - (keys.length === 1 ? 12 : keys.indexOf(key) * (GUTTER - 20) / (keys.length - 1)));
  };
  const wires = spans.map(({ from, to, a, b }): Wire => {
    const end = { x: b.x, y: b.y };
    const points = (() => {
      if (a.column === b.column) { const x = railX(a.column - 1, `in:${from}`); return [{ x: a.x, y: a.y }, { x, y: a.y }, { x, y: b.y }, end]; }
      const x = railX(a.column, from);
      const start = [{ x: a.x + a.width, y: a.y }, { x, y: a.y }];
      if (b.column === a.column + 1) return [...start, { x, y: b.y }, end];
      const key = `${from}:${b.column}`;
      const [y, far] = [laneY(key), railX(b.column - 1, key)];
      return [...start, { x, y }, { x: far, y }, { x: far, y: b.y }, end];
    })();
    return { from, to, after: isAfter(from), points };
  });
  return { wires, height: Math.max(...bottoms, ...lanes.map((key) => laneY(key) + 8)) };
}
