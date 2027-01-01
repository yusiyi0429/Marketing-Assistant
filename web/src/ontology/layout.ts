// 关系图怎么摆：三列，客户、记录、产品和活动，线都横平竖直，从两列之间的空当里走。见实施计划第 12.5 节的“本体”。
// 只算位置，不管画。多一个类、少一个类都摆得开，见 test/unit/ontology-page.test.ts。
import type { Ontology, OntologyClass, OntologyRelation } from '../../../src/api.ts';
import { SUBJECT } from './places.ts';

export type Point = { x: number; y: number };
/** x 是左边，y 是中间。root 是没有上级的，画一圈边。 */
export type Node = Point & { name: string; column: 0 | 1 | 2; width: number; root: boolean };
/** 一条线。一头是 from，一头是 to；relations 是它代表的关系，两头一样的并成一条，客群连着客户的是空的。derived 是由规则推出的，画虚线。 */
export type Wire = { from: string; to: string; relations: OntologyRelation[]; derived: boolean; points: Point[]; at: Label | null };
/** 说法写在哪里。x 是靠着的那一边，y 是上边，width 是最多能写多宽。 */
export type Label = Point & { align: 'left' | 'center' | 'right'; width: number };
export type Layout = { width: number; height: number; columns: { title: string; x: number; width: number }[]; nodes: Node[]; wires: Wire[] };

export const PILL = 32;
const TITLES = ['客户', '记录', '产品和活动'];
/** 第一行的中间。上面是列名。 */
const TOP = 59;
const ROW = 32;
/** 有线连着的，上下要留出一行说法。 */
const PITCH = 68;
const INDENT = 20;
const MIN_WIDTHS = [196, 184, 216];
const GUTTER = { min: 124, max: 150 };

/** 表 holding → holding。 */
const tableOf = (c: OntologyClass) => c.source.replace(/^表 /, '');

/** 接了数据的类分成几堆。图、列表和影响那一页都照它分。 */
export function sorted({ classes, relations }: Pick<Ontology, 'classes' | 'relations'>) {
  const connected = classes.filter((c) => c.connected);
  const of = (name: string) => connected.find((c) => c.name === name);
  /** 最近的一个接了数据的上级。 */
  const above = (name: string): string | null => { const parent = classes.find((c) => c.name === name)?.parent ?? null; return parent === null || of(parent) ? parent : above(parent); };
  const rootOf = (name: string): string => { const parent = above(name); return parent === null ? name : rootOf(parent); };
  const below = (name: string, depth = 1): { name: string; depth: number }[] => connected.filter((c) => above(c.name) === name).flatMap((c) => [{ name: c.name, depth }, ...below(c.name, depth + 1)]);

  // 一列有正反两个说法的，只画一条，用外键那一边的说法
  const holds = (r: OntologyRelation) => r.source.split('.')[0] === tableOf(of(r.of)!);
  const drawn = relations.filter((r) => {
    if (!of(r.of) || !of(r.to) || rootOf(r.of) === rootOf(r.to)) return false;
    const back = relations.find((x) => x.name === r.inverse);
    return back === undefined || holds(r) || (!holds(back) && r.name < back.name);
  });
  const partners = (name: string) => drawn.flatMap((r) => (r.of === name ? [rootOf(r.to)] : r.to === name ? [rootOf(r.of)] : []));

  const roots = connected.filter((c) => above(c.name) === null && c.name !== SUBJECT).map((c) => c.name);
  const trees = roots.filter((name) => below(name).length > 0);
  const single = roots.filter((name) => !trees.includes(name));
  const uppers = single.filter((name) => drawn.some((r) => r.of === SUBJECT && r.to === name)); // 客户指过去的
  const others = single.filter((name) => !partners(name).includes(SUBJECT) && partners(name).some((p) => trees.includes(p))); // 只和树有关系
  // 连着同一棵树的放在一起，线就不用绕
  const treeOf = (name: string) => { const at = trees.findIndex((t) => partners(name).includes(t)); return at < 0 ? trees.length : at; };
  const records = single.filter((name) => !uppers.includes(name) && !others.includes(name)).toSorted((a, b) => treeOf(a) - treeOf(b));
  return { uppers, records, trees, others, below, above, drawn };
}

/** 互相不重叠的放进同一道，返回各在第几道。 */
function lanesOf(spans: { lo: number; hi: number }[]): number[] {
  const lanes: { lo: number; hi: number }[][] = [];
  return spans.map((s) => {
    const free = lanes.findIndex((lane) => lane.every((t) => s.hi + 8 < t.lo || t.hi + 8 < s.lo));
    if (free >= 0) { lanes[free]!.push(s); return free; }
    return lanes.push([s]) - 1;
  });
}

export function layoutOf(ontology: Pick<Ontology, 'classes' | 'relations'>, width: number): Layout {
  const { uppers, records, trees, others, below, above, drawn } = sorted(ontology);

  // ---------- 上下：一列一列往下排 ----------
  type Placed = { name: string; column: 0 | 1 | 2; y: number; depth: number };
  const links: { from: string; to: string; derived: boolean; relations: OntologyRelation[] }[] = [];
  for (const r of drawn) {
    const derived = r.source.startsWith('由');
    const same = links.find((l) => l.from === r.of && l.to === r.to && l.derived === derived);
    if (same) same.relations.push(r);
    else links.push({ from: r.of, to: r.to, derived, relations: [r] });
  }
  let next = TOP;
  const middle: Placed[] = records.map((name) => {
    const y = next;
    next += PITCH + 20 * Math.max(0, links.filter((l) => l.from === name || l.to === name).length - 3);
    return { name, column: 1, y, depth: 0 };
  });
  // 客户和中间的一条记录齐平
  const subject: Placed = { name: SUBJECT, column: 0, y: Math.max(TOP + PITCH * uppers.length, middle[Math.floor((middle.length - 1) / 2)]?.y ?? TOP), depth: 0 };
  const left: Placed[] = [
    ...uppers.map((name, i): Placed => ({ name, column: 0, y: TOP + PITCH * i, depth: 2 * i })), subject,
    ...below(SUBJECT).map(({ name, depth }, i): Placed => ({ name, column: 0, y: subject.y + 34 + ROW * i, depth })),
  ];
  let last = TOP - 58;
  const right: Placed[] = [
    ...trees.flatMap((tree) => {
      const y = last + 58;
      const rows = below(tree).map(({ name, depth }, i): Placed => ({ name, column: 2, y: y + ROW * (i + 1), depth }));
      last = y + ROW * rows.length;
      return [{ name: tree, column: 2, y, depth: 0 } as Placed, ...rows];
    }),
    ...others.map((name): Placed => ({ name, column: 2, y: (last += trees.length === 0 && last < TOP ? 58 : 64), depth: 0 })),
  ];
  const placed = [...left, ...middle, ...right];
  const at = (name: string) => placed.find((p) => p.name === name)!;

  // ---------- 线走哪一道：客户那一列直接往下，隔着记录的从底下绕，别的在两列之间拐 ----------
  const kinds = links.map((link) => {
    const [a, b] = [at(link.from), at(link.to)];
    if (a.column === 0 && b.column === 0) return { ...link, way: 'down' as const, a, b };
    if (Math.abs(a.column - b.column) === 2) return { ...link, way: 'under' as const, a: a.column === 0 ? a : b, b: a.column === 0 ? b : a };
    // 好几条接到同一头的，共用一根竖线。hub 是那一头，另一头写说法
    const hub = a.column === b.column ? b : a.column === 1 ? b : a;
    return { ...link, way: 'side' as const, a: hub === b ? a : b, b: hub, gutter: Math.min(a.column, b.column) as 0 | 1 | 2 };
  });
  const under = kinds.filter((k) => k.way === 'under');
  const side = kinds.filter((k) => k.way === 'side');
  const rails = ([0, 1, 2] as const).map((gutter) => {
    const hubs = [...new Set(side.filter((k) => k.gutter === gutter).map((k) => k.b))];
    const lanes = lanesOf(hubs.map((hub) => { const ys = [hub.y, ...side.filter((k) => k.gutter === gutter && k.b === hub).map((k) => k.a.y)]; return { lo: Math.min(...ys), hi: Math.max(...ys) }; }));
    return { lane: (hub: Placed) => lanes[hubs.indexOf(hub)]!, extra: 12 * Math.max(0, ...lanes) };
  });

  // ---------- 左右 ----------
  const spread = 10 * Math.max(0, under.length - 1);
  const least = [GUTTER.min + rails[0]!.extra + spread, GUTTER.min + rails[1]!.extra + spread];
  const edge = side.some((k) => k.gutter === 2) ? 16 + rails[2]!.extra : 0;
  const total = Math.max(width, MIN_WIDTHS.reduce((a, b) => a + b) + least[0]! + least[1]! + edge);
  const spare = total - edge - MIN_WIDTHS.reduce((a, b) => a + b) - least[0]! - least[1]!;
  const wider = Math.min(GUTTER.max - GUTTER.min, Math.floor(spare / 2));
  const widths = MIN_WIDTHS.map((w) => w + Math.floor((spare - 2 * wider) / 3));
  const gutters = least.map((w) => w + wider);
  const xs = [0, widths[0]! + gutters[0]!, widths[0]! + gutters[0]! + widths[1]! + gutters[1]!];
  const nodes: Node[] = placed.map(({ name, column, y, depth }) => ({ name, column, y, x: xs[column]! + INDENT * depth, width: widths[column]! - INDENT * depth, root: above(name) === null }));
  const node = (name: string) => nodes.find((n) => n.name === name)!;
  const ends = [xs[0]! + widths[0]!, xs[1]! + widths[1]!, xs[2]! + widths[2]!];

  const floor = (middle.at(-1)?.y ?? TOP) + 50;
  const told = new Map<string, number>();
  /** 这一样在这道空当里是第几条线。 */
  const turn = (name: string, gutter: number) => { const key = `${name}/${gutter}`; const n = told.get(key) ?? 0; told.set(key, n + 1); return n; };
  const wires = kinds.map(({ way, a, b, from, to, relations, derived, ...k }): Wire => {
    const wire = (points: Point[], label: Label): Wire => ({ from, to, relations, derived, points, at: label });
    const [p, q] = [node(a.name), node(b.name)];
    if (way === 'down') {
      const [high, low] = p.y < q.y ? [p, q] : [q, p];
      const x = high.x + 26;
      const nextDown = Math.min(...nodes.filter((n) => n.column === 0 && n.y > high.y).map((n) => n.y));
      return wire([{ x, y: high.y + PILL / 2 }, { x, y: low.y - PILL / 2 }], { x: x + 12, y: (high.y + nextDown) / 2 - 9, align: 'left', width: ends[0]! - x - 12 });
    }
    if (way === 'under') {
      const i = under.findIndex((u) => u.from === from && u.to === to && u.derived === derived);
      const y = floor + 30 * i;
      const [x1, x2] = [ends[0]! + 12 + 10 * i, xs[2]! - 12 - 10 * i];
      return wire([{ x: ends[0]!, y: p.y + 7 }, { x: x1, y: p.y + 7 }, { x: x1, y }, { x: x2, y }, { x: x2, y: q.y + 7 }, { x: q.x, y: q.y + 7 }],
        { x: (x1 + x2) / 2, y: y - 22, align: 'center', width: x2 - x1 - 24 });
    }
    const gutter = (k as { gutter: 0 | 1 | 2 }).gutter;
    const lane = 12 * rails[gutter]!.lane(b);
    const i = turn(a.name, gutter);
    const y = p.y + Math.min(7 * i, 14);
    const x = gutter === 0 ? ends[0]! + 26 + spread + lane : gutter === 1 ? xs[2]! - 24 - spread - lane : ends[2]! + 14 + lane;
    const points = [{ x: gutter === 0 ? p.x : ends[gutter]!, y }, { x, y }, { x, y: q.y }, { x: gutter === 1 && q.column === 2 ? q.x : ends[q.column]!, y: q.y }];
    // 说法在自己那一头，第一条写在线上面，再有的写在线下面
    const top = i === 0 ? p.y - 21 : p.y + 10 + 20 * (i - 1);
    if (gutter === 2) return wire(points, { x: ends[2]!, y: p.y - 38 - 18 * i, align: 'right', width: widths[2]! });
    const start = gutter === 0 ? ends[0]! + 38 + spread + rails[0]!.extra : ends[1]! + 12;
    return wire(points, { x: start, y: top, align: 'left', width: (gutter === 0 ? xs[1]! : xs[2]! - 24 - spread - rails[1]!.extra) - start - 6 });
  });
  const members = nodes.filter((n) => n.column === 0 && !n.root).map((n): Wire => {
    const up = node(above(n.name)!);
    return { from: up.name, to: n.name, relations: [], derived: true, points: [{ x: up.x + 11, y: up.y + PILL / 2 }, { x: up.x + 11, y: n.y }, { x: n.x, y: n.y }], at: null };
  });
  const bottom = Math.max(...nodes.map((n) => n.y + 20), ...(under.length > 0 ? [floor + 30 * (under.length - 1) + 8] : []));
  return { width: total, height: bottom, columns: TITLES.map((title, i) => ({ title, x: xs[i]!, width: widths[i]! })), nodes, wires: [...members, ...wires] };
}
