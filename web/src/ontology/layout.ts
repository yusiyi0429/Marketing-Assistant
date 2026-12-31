// 本体图怎么摆：客户在中间，客群在上面，只和客户有关系的记录在左边和下面，连着产品、活动的记录在右边，有下级的类列成一张卡。
// 只有名称的类，没有判定条件，也没有关系，连不到哪里，一行一行排在最下面。
// 只算位置，不管画。多一个类、少一个类都摆得开，见 test/unit/ontology-page.test.ts。
import type { Ontology } from '../../../src/api.ts';
import { isSegment, SUBJECT } from './places.ts';

export type Point = { x: number; y: number };
/** x、y 是中心。 */
export type Pill = Point & { name: string; width: number };
/** x、y 是左上角。rows 的 y 是那一行的中间。 */
export type Tree = Point & { name: string; width: number; height: number; rows: { name: string; depth: number; y: number }[] };
export type Line = { relation: string; label: string; from: string; to: string; path: string; /** 说法写在哪里。 */ at: Point };
export type Layout = {
  height: number; rowHeight: number;
  subject: Point & { name: string; radius: number };
  segments: Pill[]; records: Pill[]; trees: Tree[]; lines: Line[];
  /** 只有名称的类，和它们上面那几个字写在哪里。 */
  named: { pills: Pill[]; at: Point };
  /** 从客群到客户的虚线，和“客群”两个字写在哪里。 */
  members: { paths: string[]; at: Point };
};

export const PILL = 44;
export const NAMED = '只有名称';
export const HEAD = 48;
const FOOT = 12;
const RADIUS = 64;
/** 搜索框占着左上角。 */
const TOP = 60;
/** 药丸和客户之间、药丸和树之间，至少留一个说法的宽。 */
const GAP = 78;

/** 说法在线上的哪里：先试正中，再往两头找。 */
const ALONG = Array.from({ length: 11 }, (_, i) => 0.5 + (i % 2 === 0 ? 1 : -1) * Math.ceil(i / 2) * 0.07);

const count = new Intl.NumberFormat('en-US');
/** 汉字一个字宽，数字和字母约半个。画的时候照算出来的宽度给，差一两个像素看不出来。 */
export const textWidth = (text: string, size: number) => [...text].reduce((sum, c) => sum + (c.charCodeAt(0) < 128 ? 0.58 : 1) * size, 0);
const pillWidth = ({ label, count: n }: Ontology['classes'][number]) => Math.ceil(42 + textWidth(label, 14) + textWidth(count.format(n), 12));

const clamp = (low: number, n: number, high: number) => Math.max(low, Math.min(n, high));
const round = (n: number) => Math.round(n * 10) / 10;

/** 两头各顺着一个方向出去的曲线。on 是线上的一点，0 是起点，1 是终点。 */
function curve(from: Point & { out: Point }, to: Point & { out: Point }): { path: string; on: (t: number) => Point } {
  const reach = Math.hypot(to.x - from.x, to.y - from.y) * 0.36;
  const a = { x: from.x + from.out.x * reach, y: from.y + from.out.y * reach };
  const b = { x: to.x + to.out.x * reach, y: to.y + to.out.y * reach };
  return {
    path: `M${[from, a].map((p) => `${round(p.x)} ${round(p.y)}`).join(' C ')}, ${round(b.x)} ${round(b.y)}, ${round(to.x)} ${round(to.y)}`,
    on: (t) => {
      const mix = (k: 'x' | 'y') => (1 - t) ** 3 * from[k] + 3 * (1 - t) ** 2 * t * a[k] + 3 * (1 - t) * t ** 2 * b[k] + t ** 3 * to[k];
      return { x: mix('x'), y: mix('y') };
    },
  };
}

export function layoutOf({ classes, relations }: Pick<Ontology, 'classes' | 'relations'>, width: number, viewHeight: number): Layout {
  const childrenOf = (name: string) => classes.filter((c) => c.parent === name);
  const rootOf = (name: string): string => { const parent = classes.find((c) => c.name === name)?.parent ?? null; return parent === null ? name : rootOf(parent); };
  const below = (name: string, depth = 0): { name: string; depth: number }[] => childrenOf(name).flatMap((c) => [{ name: c.name, depth }, ...below(c.name, depth + 1)]);
  const roots = classes.filter((c) => c.parent === null && c.name !== SUBJECT);
  const isTree = (name: string) => name !== SUBJECT && childrenOf(name).length > 0; // 客户的下级是客群，画在它上面

  // 一列有正反两个说法的，只画一条，用从客户出发的那个
  const drawn = relations.filter((r) => rootOf(r.of) !== rootOf(r.to) && (r.inverse === null || r.of === SUBJECT || (r.to !== SUBJECT && r.name < r.inverse)));
  const others = (name: string) => drawn.flatMap((r) => (r.of === name ? [rootOf(r.to)] : r.to === name ? [rootOf(r.of)] : []));
  const treeOf = (name: string) => others(name).find(isTree);
  const segments = classes.filter((c) => rootOf(c.name) === SUBJECT && isSegment(c));
  const named = classes.filter((c) => c.name !== SUBJECT && !segments.includes(c) && (rootOf(c.name) === SUBJECT || (c.parent === null && !isTree(c.name) && others(c.name).length === 0)));
  const pills = roots.filter((c) => !isTree(c.name) && !named.includes(c));
  const beside = pills.filter((c) => treeOf(c.name) !== undefined && others(c.name).includes(SUBJECT)); // 客户和树之间
  const under = pills.filter((c) => treeOf(c.name) !== undefined && !beside.includes(c)); // 只和树有关系，放在树下面
  const around = pills.filter((c) => treeOf(c.name) === undefined);

  // ---------- 右边的树：行高随窗口的高矮，放得下就宽松些 ----------
  const branches = roots.filter((c) => isTree(c.name)).map((c) => ({ name: c.name, rows: below(c.name), under: under.filter((p) => treeOf(p.name) === c.name) }));
  const fixed = branches.reduce((sum, b) => sum + HEAD + FOOT + (b.under.length > 0 ? 40 + PILL : 0), 24 * Math.max(0, branches.length - 1));
  const rowHeight = clamp(30, Math.floor((viewHeight - fixed) / Math.max(1, branches.reduce((n, b) => n + b.rows.length, 0))), 40);
  const treeWidth = clamp(224, Math.round(width * 0.26), 300);
  const treeX = branches.length > 0 ? width - treeWidth : width;
  const records: Pill[] = [];
  let y = 0;
  const trees = branches.map((b): Tree => {
    const tree = { name: b.name, x: treeX, y, width: treeWidth, height: HEAD + FOOT + b.rows.length * rowHeight, rows: b.rows.map((r, i) => ({ ...r, y: y + HEAD + (i + 0.5) * rowHeight })) };
    y += tree.height;
    let x = treeX;
    for (const p of b.under) {
      records.push({ name: p.name, width: pillWidth(p), x: x + pillWidth(p) / 2, y: y + 40 + PILL / 2 });
      x += pillWidth(p) + 12;
    }
    y += (b.under.length > 0 ? 40 + PILL : 0) + 24;
    return tree;
  });
  // 客户和树之间一条关系一道，多于五道的要高一些、往下多占一些，不然说法没有地方写
  const across = drawn.filter((r) => [r.of, r.to].includes(SUBJECT) && [r.of, r.to].some((end) => end !== SUBJECT && isTree(rootOf(end)))).length + beside.length;
  const height = Math.max(y - 24, 620 + Math.max(0, across - 5) * 56, Math.min(viewHeight, 860));

  // ---------- 中间：左右都要放得下一枚记录 ----------
  const widest = (list: typeof classes) => Math.max(0, ...list.map(pillWidth));
  const rows: (typeof classes)[] = [];
  for (let i = segments.length; i > 0; i -= 3) rows.unshift(segments.slice(Math.max(0, i - 3), i));
  const left = widest(around) + GAP + RADIUS;
  const right = RADIUS + GAP + widest(beside) + GAP;
  const x = left + Math.max(0, treeX - left - right) * 0.45;
  const arched = segments.length <= 3 && segments.length > 1;
  // 最上面一排的中心不高于 TOP 加半枚
  const lowest = TOP + 20 + (arched ? 56 : (Math.max(1, rows.length) - 1) * 56);
  const middle = Math.max(height * 0.47, segments.length > 0 ? lowest + 120 + RADIUS : 0);
  const subject = { name: SUBJECT, x, y: middle, radius: RADIUS };

  const spot = (c: (typeof classes)[number], at: Point): Pill => ({ name: c.name, width: pillWidth(c), ...at });
  const base = Math.max(lowest, middle - RADIUS - 156);
  const placedSegments = rows.flatMap((row, r) => {
    const step = widest(row) + (arched ? 4 : 16);
    return row.map((c, i) => {
      const offset = i - (row.length - 1) / 2;
      return spot(c, { x: x + offset * step, y: base - (rows.length - 1 - r) * 56 - (arched && offset === 0 ? 56 : 0) });
    });
  });

  // 沿着四分之一个椭圆，从正左边到正下方。多于三枚的，从左上一点开始，上下隔得一样远
  const crowded = around.length > 3;
  const [rx, ry] = [x - widest(around) / 2 - 2, Math.min(height - 24 - PILL / 2 - middle, 312)];
  records.push(...around.map((c, i) => {
    const along = around.length === 1 ? 0 : i / (around.length - 1);
    const drop = crowded ? -0.26 + 1.26 * along : Math.sin((along * Math.PI) / 2);
    return spot(c, { x: x - rx * Math.sqrt(1 - drop ** 2), y: middle + ry * drop });
  }));

  // ---------- 客户和树之间：一条关系一道，照树的先后从上往下。直接连到树的在前。几枚记录里名字短的在前，占的地方窄，不挡住客群的虚线 ----------
  const lanes = trees.flatMap((t) => [
    ...drawn.filter((r) => [r.of, r.to].includes(SUBJECT) && [r.of, r.to].some((end) => rootOf(end) === t.name)).map((r) => ({ tree: t, record: null, relation: r.name })),
    ...beside.filter((c) => treeOf(c.name) === t.name).toSorted((a, b) => a.label.length - b.label.length).map((c) => ({ tree: t, record: c, relation: null })),
  ]).map((lane, i, all) => ({ ...lane, y: all.length === 1 ? middle : middle - 80 + ((height - (across > 5 ? 80 : 154) - (middle - 80)) * i) / (all.length - 1) }));
  for (const { record, y: at } of lanes) if (record) records.push(spot(record, { x: x + RADIUS + (treeX - x - RADIUS) * 0.46, y: at })); // 到树那一头的说法更长，多留一点

  // ---------- 连线 ----------
  const pillOf = (name: string) => records.find((p) => p.name === name)!;
  const atSubject = (to: Point) => {
    const far = Math.hypot(to.x - x, to.y - middle);
    const out = { x: (to.x - x) / far, y: (to.y - middle) / far };
    return { x: x + out.x * RADIUS, y: middle + out.y * RADIUS, out };
  };
  /** 从药丸朝着对方的那一边的正中出去。上下两边的往对方那头偏一点。挤的时候尽量走左右两边，免得穿过上面那枚。 */
  const atPill = ({ x: px, y: py, width: w }: Pill, other: Point) => {
    const [dx, dy] = [other.x - px, other.y - py];
    return Math.abs(dx) > (crowded ? w / 2 : Math.abs(dy)) ? { x: px + (Math.sign(dx) * w) / 2, y: py, out: { x: Math.sign(dx), y: 0 } }
      : { x: px + clamp(-w / 4, dx * 0.15, w / 4), y: py + (Math.sign(dy) * PILL) / 2, out: { x: 0, y: Math.sign(dy) } };
  };
  /** 连到树的左边：在来的那道和树的中间取中，不出这张卡，挨着的两条至少隔 24。连到下级的，对着那一行。 */
  const ends = new Map<Tree, { from: number; y: number }[]>();
  for (const { tree, y: from } of lanes) {
    const above = ends.get(tree) ?? [];
    const own = clamp(tree.y + HEAD, (from + tree.y + tree.height / 2) / 2, tree.y + tree.height - 28);
    ends.set(tree, [...above, { from, y: Math.max(own, (above.at(-1)?.y ?? -Infinity) + 24) }]);
  }
  const atTree = (tree: Tree, end: string, from: number) => ({
    x: tree.x, y: tree.rows.find((r) => r.name === end)?.y ?? ends.get(tree)!.find((e) => e.from === from)!.y, out: { x: -1, y: 0 },
  });
  const members = {
    paths: placedSegments.map((p) => curve({ x: p.x, y: p.y + PILL / 2, out: { x: 0, y: 1 } }, atSubject({ x: x + (p.x - x) * 0.6, y: middle - RADIUS * 2 })).path),
    at: { x, y: middle - RADIUS - 44 },
  };
  const written = [{ ...members.at, half: textWidth('客群', 12) / 2 }];
  /** 说法写在线的正中，碰着别的说法、压着别的线、压着哪枚记录或者哪张卡，就顺着线挪一点。几条线挨得太近躲不开的，压着线也写。 */
  const isClear = (p: Point, half: number) =>
    written.every((other) => Math.abs(other.x - p.x) > other.half + half + 4 || Math.abs(other.y - p.y) > 18)
    && records.every((other) => Math.abs(other.x - p.x) > other.width / 2 + half + 2 || Math.abs(other.y - p.y) > PILL / 2 + 10)
    && trees.every((t) => t.x > p.x + half + 2 || p.y < t.y - 10 || p.y > t.y + t.height + 10);
  const write = (label: string, on: (t: number) => Point, others: Point[]): Point => {
    const half = textWidth(label, 12) / 2;
    const clear = [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9].flatMap((aside) => ALONG.map(on).map((p) => ({ x: p.x + aside * half, y: p.y }))).filter((p) => isClear(p, half));
    const at = clear.find((p) => others.every((o) => Math.abs(o.x - p.x) > half + 1 || Math.abs(o.y - p.y) > 9)) ?? clear[0] ?? on(0.5);
    written.push({ ...at, half });
    return at;
  };
  const curves = drawn.map((r): Line & { on?: (t: number) => Point } => {
    const treeEnd = [r.of, r.to].find((end) => trees.some((t) => t.name === rootOf(end)));
    const tree = trees.find((t) => t.name === rootOf(treeEnd ?? ''));
    const near = [r.of, r.to].find((end) => end !== treeEnd)!;
    const line = { relation: r.name, label: r.label, from: r.of, to: r.to };
    if (tree && under.some((c) => c.name === near)) {
      const p = pillOf(near);
      return { ...line, path: `M${round(p.x)} ${round(p.y - PILL / 2)} L${round(p.x)} ${round(tree.y + tree.height)}`, at: { x: p.x, y: p.y - PILL / 2 - 20 } };
    }
    let drawnCurve: ReturnType<typeof curve>;
    if (tree && near === SUBJECT) {
      const end = atTree(tree, treeEnd!, lanes.find((l) => l.relation === r.name)!.y);
      drawnCurve = curve(atSubject(end), end);
    } else if (tree) {
      const p = pillOf(near);
      const end = atTree(tree, treeEnd!, p.y);
      drawnCurve = curve(atPill(p, { x: end.x, y: p.y }), end);
    } else if ([r.of, r.to].includes(SUBJECT)) {
      const p = pillOf(r.of === SUBJECT ? r.to : r.of);
      drawnCurve = curve(atSubject(p), atPill(p, subject));
    } else {
      const [a, b] = [pillOf(r.of), pillOf(r.to)];
      drawnCurve = curve(atPill(a, b), atPill(b, a));
    }
    // 又平又短、写不下说法的，写在线的上面
    const [first, last] = [drawnCurve.path.slice(1), drawnCurve.path].map((p, i) => (i === 0 ? p.split(' C ')[0] : p.split(', ').at(-1))!.split(' ').map(Number) as [number, number]);
    const isShort = Math.abs(first![1] - last![1]) < 8 && Math.abs(first![0] - last![0]) < textWidth(r.label, 12) + 40;
    return { ...line, path: drawnCurve.path, at: subject, on: (t) => { const p = drawnCurve.on(t); return { x: p.x, y: p.y - (isShort ? 15 : 0) }; } };
  });
  const passed = curves.map(({ on }) => (on ? Array.from({ length: 101 }, (_, i) => on(i / 100)) : []));
  const lines = curves.map(({ on, ...line }, i): Line => (on ? { ...line, at: write(line.label, on, passed.flatMap((points, k) => (k === i ? [] : points))) } : line));

  // ---------- 最下面：只有名称的，从左往右排，排满了换行 ----------
  const namedAt = { x: textWidth(NAMED, 12) / 2 + 6, y: height + 36 };
  let [along, line] = [0, namedAt.y + 16 + PILL / 2];
  const placedNamed = named.map((c): Pill => {
    const w = Math.ceil(36 + textWidth(c.label, 14));
    if (along > 0 && along + w > width) [along, line] = [0, line + PILL + 12];
    along += w + 12;
    return { name: c.name, width: w, x: along - 12 - w / 2, y: line };
  });
  return {
    height: named.length > 0 ? line + PILL / 2 : height, rowHeight, subject, segments: placedSegments, records, trees, lines, members,
    named: { pills: placedNamed, at: namedAt },
  };
}
