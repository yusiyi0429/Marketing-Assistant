// 本体平台的页面里不画东西的几块：两张图怎么摆、门槛、复核一个发布、搜索、地址。
import { describe, expect, test } from 'vitest';
import type { GateChange, Ontology, ReleaseChange, Sweep } from '../../src/api.ts';
import { definitionsOf } from '../../src/platform/definitions.ts';
import { gridOf } from '../../src/platform/sweep.ts';
import { compileRules } from '../../src/rules/compile.ts';
import { generate } from '../../src/rules/generate.ts';
import { parseRules } from '../../src/rules/load.ts';
import { changedIn } from '../../web/src/ontology/edits.ts';
import { barsOf, gateIn, inUnit } from '../../web/src/ontology/gate.ts';
import { boardOf, columnsOf, edgesOf, reach, ROW, wiresOf } from '../../web/src/ontology/impact.ts';
import { layoutOf, PILL, type Layout, type Point } from '../../web/src/ontology/layout.ts';
import { candidateAt, editAt, impactAt, itemAt, nameOf, placeOf, releaseAt, termAt, UNCONNECTED, WORKING } from '../../web/src/ontology/places.ts';
import { bySubject, nextOf, split, titleOf } from '../../web/src/ontology/review.ts';
import { entriesOf, search } from '../../web/src/ontology/search.ts';
import { readSemantics, readTree, stockedIn } from '../fixtures.ts';

const semantics = readSemantics();
const files = readTree('ontology', 'rules', 'functions', 'actions');
const { view } = definitionsOf(files, semantics, generate(compileRules(parseRules(files), semantics), semantics.vocabulary.enumValues, '2026-12-28').campaigns);
/** 没接数据的：没有表，没有规则，不在 campaigns.ttl 里，数据里也没有的产品类。 */
const stocked = stockedIn(semantics);
const isConnected = (name: string) => {
  const { ancestors, definedIn } = semantics.vocabulary.classes.get(name)!;
  return stocked.has(name) || definedIn !== null || semantics.bindings.some((b) => b.class === name) || ['Campaign', 'Policy'].some((root) => ancestors.includes(root));
};
const classes = view.classes.map((c) => ({ ...c, count: 123_456, connected: isConnected(c.name), missed: null }));
const connected = classes.filter((c) => c.connected).map((c) => c.name);
const ontology: Ontology = {
  release: 1, as_of: '2026-12-28', ...view, classes, campaigns: view.campaigns.map((c) => ({ ...c, contactable: 4_924 })),
  tables: view.tables.map((t) => ({ ...t, classes: t.classes.filter(isConnected) })), flow: view.flow.filter((f) => !classes.some((c) => c.name === f.from && !c.connected)),
};

type Box = { name: string; left: number; right: number; top: number; bottom: number };
/** 线上相邻两点之间的一段。碰到边不算压着。 */
const crosses = (points: Point[], b: Box) => points.slice(1).some((q, i) => {
  const p = points[i]!;
  return Math.min(p.x, q.x) < b.right - 1 && Math.max(p.x, q.x) > b.left + 1 && Math.min(p.y, q.y) < b.bottom - 1 && Math.max(p.y, q.y) > b.top + 1;
});
/** 两条线有一段叠在一起，看起来就是一条。 */
const merges = (a: Point[], b: Point[]) => a.slice(1).some((q, i) => b.slice(1).some((s, j) => {
  const [p, r] = [a[i]!, b[j]!];
  const along = (k: 'x' | 'y', n: 'x' | 'y') => p[k] === q[k] && r[k] === s[k] && p[k] === r[k] && Math.max(Math.min(p[n], q[n]), Math.min(r[n], s[n])) < Math.min(Math.max(p[n], q[n]), Math.max(r[n], s[n]));
  return along('x', 'y') || along('y', 'x');
}));
const isSquare = (points: Point[]) => points.slice(1).every((q, i) => q.x === points[i]!.x || q.y === points[i]!.y);
const clashes = (a: Box[], b: Box[]) => a.flatMap((p) => b.filter((q) => p !== q && p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom).map((q) => `${p.name} 压着 ${q.name}`));

describe('关系图怎么摆', () => {
  const boxesOf = ({ nodes }: Layout): Box[] => nodes.map((n) => ({ name: n.name, left: n.x, right: n.x + n.width, top: n.y - PILL / 2, bottom: n.y + PILL / 2 }));
  /** 说法是 13px 的字，一行高 18。汉字一个一格，别的约半格。 */
  const textWidth = (text: string) => [...text].reduce((sum, c) => sum + (c > '⺀' ? 13 : 7.5), 0);
  const labelsOf = ({ wires }: Layout): (Box & { wire: Layout['wires'][number]; room: number })[] => wires.flatMap((wire) => {
    if (!wire.at) return [];
    const { at: { x, y, align, width: room }, relations, derived } = wire;
    const width = textWidth((derived ? '由规则推出：' : '') + relations.map((r) => r.label).join('、'));
    const left = { left: x, center: x - width / 2, right: x - width }[align];
    return [{ name: relations[0]!.name, left, right: left + width, top: y, bottom: y + 18, wire, room }];
  });

  /** 往后采纳了新的类：客群 15 个，只和客户有关系的记录两种，只和产品有关系的一种。 */
  const like = (name: string, more: object) => ({ ...classes.find((c) => c.name === name)!, ...more });
  const relation = (name: string, more: object) => ({ ...ontology.relations.find((r) => r.name === name)!, ...more });
  const grown: Ontology = {
    ...ontology,
    classes: [
      ...classes, ...['高净值客户', '养老金客户', '活期闲钱客户'].map((label, i) => like('PayrollCustomer', { name: `Segment${i}`, label })),
      ...['投诉记录', '网点到访记录'].map((label, i) => like('Contact', { name: `Record${i}`, label, source: `表 record${i}` })), like('Contact', { name: 'Quote', label: '报价', source: '表 quote' }),
    ],
    relations: [
      ...ontology.relations, ...[0, 1].map((i) => relation('feedbackOf', { name: `recordOf${i}`, label: '记录的客户', of: `Record${i}`, source: `record${i}.customer_id`, inverse: null })),
      relation('ofProduct', { name: 'quoteOf', label: '报价的产品', of: 'Quote', source: 'quote.product_id', inverse: null }),
    ],
  };
  const WIDTHS = [600, 860, 872, 920, 984, 1_032, 1_100, 1_200];
  test.each([['现在的本体', ontology], ['多几个类', grown]] as const)('%s：宽窄都不互相压着，也不出边', (_, o) => {
    for (const width of WIDTHS) {
      const layout = layoutOf(o, width);
      const [boxes, labels] = [boxesOf(layout), labelsOf(layout)];
      expect(clashes(boxes, boxes), `${width}`).toEqual([]);
      expect(clashes(labels, [...boxes, ...labels]), `${width}`).toEqual([]);
      expect(labels.filter((l) => l.right - l.left > l.room).map((l) => l.name), `${width} 写不下`).toEqual([]);
      for (const b of [...boxes, ...labels]) expect(b.left >= 0 && b.right <= layout.width && b.top >= 0 && b.bottom <= layout.height, `${width} ${b.name} ${JSON.stringify([b.left, b.right, b.top, b.bottom])}`).toBe(true);
      expect(layout.wires.flatMap((w) => w.points).filter((p) => p.x < 0 || p.x > layout.width || p.y < 0 || p.y > layout.height), `${width} 线出了边`).toEqual([]);
    }
  });

  test.each([['现在的本体', ontology], ['多几个类', grown]] as const)('%s：线横平竖直，不从哪一样上面穿过去，也不压着别的线的说法', (_, o) => {
    for (const width of WIDTHS) {
      const layout = layoutOf(o, width);
      expect(layout.wires.filter((w) => !isSquare(w.points))).toEqual([]);
      expect(layout.wires.flatMap((w) => [
        ...boxesOf(layout).filter((b) => crosses(w.points, b)).map((b) => `${w.from}-${w.to} 穿过 ${b.name}`),
        ...labelsOf(layout).filter((l) => l.wire !== w && crosses(w.points, l)).map((l) => `${w.from}-${w.to} 压着 ${l.name}`),
      ]), `${width}`).toEqual([]);
      const apart = layout.wires.flatMap((a, i) => layout.wires.slice(i + 1).filter((b) => ![a.from, a.to].some((name) => name === b.from || name === b.to) && merges(a.points, b.points)).map((b) => `${a.from}-${a.to} 叠着 ${b.from}-${b.to}`));
      expect(apart, `${width} 两头都不一样的线`).toEqual([]);
    }
  });

  test('接了数据的类一个不少，没接的一个不画。一列有正反两个说法的只画一条', () => {
    const { nodes, wires } = layoutOf(ontology, 1_032);
    expect(connected).toHaveLength(38);
    expect(nodes.map((n) => n.name).sort()).toEqual([...connected].sort());
    expect(nodes.map((n) => n.name)).not.toContain('DemandDepositCustomer');
    const drawn = wires.flatMap((w) => w.relations.map((r) => r.name));
    const told = ontology.relations.filter((r) => drawn.includes(r.name) || (r.inverse !== null && drawn.includes(r.inverse))).map((r) => r.name);
    // 两头都是营销活动的不画，在详情里看
    expect(ontology.relations.filter((r) => connected.includes(r.of) && connected.includes(r.to) && !told.includes(r.name)).map((r) => [r.name, r.of, r.to])).toEqual([['notAlongside', 'Campaign', 'Campaign']]);
    expect(ontology.relations.filter((r) => r.inverse !== null && drawn.includes(r.name) && drawn.includes(r.inverse))).toEqual([]);
  });

  test('客群挂在客户下面，记录在中间，产品和活动在右边，一级一级往里缩', () => {
    const segments = [
      'AffluentCustomer', 'CreditCardHolder', 'DormantCustomer', 'FundCustomer', 'HighFrequencySpender', 'NearMaturityTimeDepositCustomer', 'NearRetirementCustomer', 'NewCustomer', 'PayrollCustomer',
      'SeniorCustomer', 'WealthProductMaturityCustomer', 'YoungCustomer',
    ];
    const { nodes } = layoutOf(ontology, 1_032);
    const of = (name: string) => nodes.find((n) => n.name === name)!;
    expect(ontology.classes.filter((c) => c.conditions.length > 0).map((c) => c.name).sort()).toEqual(segments);
    expect(entriesOf(ontology).filter((e) => e.kind === '客群').map((e) => e.name).sort()).toEqual(segments);
    expect(['Customer', 'PayrollCustomer', 'Holding', 'Product', 'Campaign'].map((name) => of(name).column)).toEqual([0, 0, 1, 2, 2]);
    expect(['Product', 'TimeDeposit', 'LumpSumDeposit'].map((name) => of(name).x - of('Product').x)).toEqual([0, 20, 40]);
    expect(['Customer', 'CreditCardHolder', 'HighFrequencySpender'].map((name) => of(name).x)).toEqual([0, 20, 40]);
  });
});

describe('影响：从哪里来，会动到哪里', () => {
  const edges = edgesOf(ontology);
  const columns = columnsOf(ontology);

  test('财富客户：从月资产记录来，动到两个活动，来处里没有别的客群', () => {
    const { up, down } = reach(edges, 'AffluentCustomer');
    expect([...down].sort()).toEqual(['AffluentWealthInvite', 'PlatinumUpgrade']);
    expect([...up].sort()).toEqual(['MonthlyAsset', 'asset_monthly', 'average_assets', 'monthsAgo']);
  });

  test('高频消费客户引用了持卡客户，连得到它；还没有活动用，再往右是空的', () => {
    const { up, down } = reach(edges, 'HighFrequencySpender');
    expect([[...down], up.has('CreditCardHolder'), up.has('card_spend_count')]).toEqual([[], true, true]);
  });

  test('活动的人数还没有算好，图照样摆，只有活动在等', () => {
    const waiting = columnsOf({ ...ontology, campaigns: ontology.campaigns.map((c) => ({ ...c, contactable: null })) });
    const items = waiting.flatMap((c) => c.groups.flatMap((g) => g.items));
    expect(items.filter((i) => i.count === null).map((i) => i.name).sort()).toEqual(ontology.campaigns.map((c) => c.name).sort());
    const places = (c: typeof columns) => boardOf(c, 1_200).nodes.map(({ name, x, y, width }) => ({ name, x, y, width }));
    expect(places(waiting)).toEqual(places(columns));
  });

  test('一直走到底，兜圈子也停得下来', () => {
    const loop = [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'b' }, { from: 'c', to: 'd' }, { from: 'x', to: 'd' }];
    expect(reach(loop, 'b')).toEqual({ up: new Set(['a', 'b', 'c']), down: new Set(['b', 'c', 'd']) });
    expect(reach(loop, 'x')).toEqual({ up: new Set(), down: new Set(['d']) });
  });

  test('五列里名字不重，两头都在图上', () => {
    const names = columns.flatMap((c) => c.groups.flatMap((g) => g.items.map((i) => i.name)));
    expect(names.length).toBe(new Set(names).size);
    expect([...new Set(edges.flatMap((e) => [e.from, e.to]))].filter((name) => !names.includes(name))).toEqual([]);
  });

  test('不管选哪一样，线都横平竖直，不出图，不穿过没有点亮的；会动到的才是粗的', () => {
    for (const width of [700, 943, 1_016, 1_200]) {
      const board = boardOf(columns, width);
      const boxes = board.nodes.map((n): Box => ({ name: n.name, left: n.x, right: n.x + n.width, top: n.y - ROW / 2, bottom: n.y + ROW / 2 }));
      expect(clashes(boxes, boxes)).toEqual([]);
      for (const { name } of board.nodes) {
        const { wires, height } = wiresOf(board, edges, name);
        const { up, down } = reach(edges, name);
        expect(wires.filter((w) => !isSquare(w.points) || w.points.some((p) => p.x < 0 || p.x > board.width || p.y < 0 || p.y > height)), name).toEqual([]);
        expect(wires.flatMap((w) => boxes.filter((b) => crosses(w.points, b)).map((b) => `${w.from}-${w.to} 穿过 ${b.name}`)), name).toEqual([]);
        expect(new Set(wires.filter((w) => w.after).map((w) => w.to)), name).toEqual(down);
        expect(new Set(wires.filter((w) => !w.after).map((w) => w.from)), name).toEqual(up);
      }
    }
  });
});

describe('门槛', () => {
  const sweep: Sweep = {
    segment: 'AffluentCustomer', label: '财富客户', phrase: '近 3 个整月的月日均资产平均不低于', value: 500_000, scale: 10_000, unit: '万元', step: 50_000, campaigns: [], quotes: [],
    points: Array.from({ length: 101 }, (_, i) => ({ value: 200_000 + 10_000 * i, count: 1_000 - 10 * i, contactable: [] })),
  };

  test('打的数照单位认，对不上的说清楚为什么，没打完的不说', () => {
    expect([gateIn('60', sweep), gateIn('107.0', sweep)]).toEqual([{ value: 600_000 }, { value: 1_070_000 }]);
    expect(gateIn('', sweep)).toEqual({ value: null, why: null });
    expect(gateIn('60.5', sweep)).toEqual({ value: null, why: '人数每 1 万元算一档' });
    expect([gateIn('6', sweep), gateIn('300', sweep)]).toEqual([{ value: null, why: '人数只算了 20 到 120 万元' }, { value: null, why: '人数只算了 20 到 120 万元' }]);
    expect(gateIn('1.2.3', sweep).value).toBeNull();
    const ratio = { ...sweep, scale: 1, unit: '倍', value: 0.3, points: [0.1, 0.2, 0.1 + 0.2, 0.4].map((value) => ({ value, count: 1, contactable: [] })) };
    expect(gateIn('0.3', ratio)).toEqual({ value: 0.1 + 0.2 }); // 小数有误差也对得上
  });

  test('一根柱子隔 step，正中间就是它的门槛。原来的总有刻度，挨着它的让开', () => {
    const { bars, at } = barsOf(sweep);
    expect([bars.length, bars[0]!.value, bars.at(-1)!.value]).toEqual([21, 200_000, 1_200_000]);
    expect([at(200_000), at(700_000), at(1_200_000)].map((x) => Math.round(x * 100) / 100)).toEqual([2.38, 50, 97.62]);
    expect(bars.filter((b) => b.hasLabel).map((b) => b.value / 10_000)).toEqual([20, 40, 50, 60, 80, 100, 120]);
    expect(barsOf({ ...sweep, value: 450_000 }).bars.filter((b) => b.hasLabel).map((b) => b.value / 10_000)).toEqual([20, 45, 60, 80, 100, 120]);
    // 62 万也有一根，两边照它隔开
    const odd = barsOf({ ...sweep, value: 620_000 });
    expect(odd.bars.slice(0, 3).map((b) => b.value)).toEqual([220_000, 270_000, 320_000]);
    expect(odd.bars.filter((b) => b.hasLabel).map((b) => b.value / 10_000)).toEqual([22, 42, 62, 82, 102]);
    expect(odd.at(200_000)).toBeGreaterThan(-2);
  });

  test.each([[0.3, false], [3, true], [365, true], [620_000, false], [1_000_000, false]])('后端给的刻度都画得出来：%s', (value, whole) => {
    const { step, gates } = gridOf(value, whole);
    const own: Sweep = { ...sweep, scale: 1, unit: '次', value, step, points: gates.map((gate) => ({ value: gate, count: 1, contactable: [] })) };
    const { bars } = barsOf(own);
    expect(bars.length).toBeGreaterThanOrEqual(20);
    expect(bars.length).toBeLessThanOrEqual(24);
    expect(bars.find((b) => b.value === value)?.hasLabel).toBe(true);
    expect(bars.slice(1).every((b, i) => Math.abs(b.value - bars[i]!.value - step) < step / 1_000)).toBe(true);
    for (const gate of gates) expect(gateIn(inUnit(gate, own), own)).toEqual({ value: gate });
  });

  test('一行里只划掉变了的那几个字，数字不拆开', () => {
    expect(changedIn('value: 500000}', 'value: 600000}')).toEqual({ head: 'value: ', gone: '500000', come: '600000', tail: '}' });
    expect(changedIn('不低于 50 万元。', '不低于 55 万元。')).toEqual({ head: '不低于 ', gone: '50', come: '55', tail: ' 万元。' });
    expect(changedIn('一样', '一样')).toEqual({ head: '一样', gone: '', come: '', tail: '' });
    expect(changedIn('aa', 'aaa')).toEqual({ head: 'aa', gone: '', come: 'a', tail: '' });
  });
});

describe('复核一个发布', () => {
  const change = (id: string, moves: string[] | null, more: Partial<ReleaseChange> = {}): ReleaseChange =>
    ({ id, title: id, says: [`改了${id}`], file: 'ontology/bank.ttl', before: null, after: null, review: null, subject: id, sort: '改说明', note: null, moves, gate: null, ...more }) as ReleaseChange;
  const passed = { verdict: 'passed', reason: null, by: '周宁', at: '2027-01-01T14:30:00+08:00' } as const;
  const [rich, relation, derived] = [change('口径', ['AffluentCustomer']), change('关系', []), change('换算', [])];

  test('标题说几处会动到人。没有算过的不说', () => {
    expect(titleOf(2, [rich, relation, derived])).toBe('发布 2，只有 1 处会动到人');
    expect(titleOf(2, [rich, change('函数', ['DormantWakeup']), relation])).toBe('发布 2，有 2 处会动到人');
    expect(titleOf(2, [relation, derived])).toBe('发布 2，没有一处会动到人');
    expect([titleOf(2, [rich]), titleOf(2, [rich, change('函数', ['DormantWakeup'])])]).toEqual(['发布 2，改的这 1 处会动到人', '发布 2，2 处都会动到人']);
    expect([titleOf(2, [change('口径', null), relation]), titleOf(1, [])]).toEqual(['发布 2', '发布 1']);
  });

  test('没有算过人数的说不准，要一处一处看，不能一起通过', () => {
    expect(split([rich, relation, change('旧的', null)])).toEqual({ moving: [rich, change('旧的', null)], quiet: [relation] });
  });

  test('同一样东西的声明和口径并成一行，写明几处', () => {
    const [declared, rule] = [change('未持有定期存款的客户', [], { subject: 'NoTimeDeposit', sort: '新客群' }), change('未持有定期存款的客户的口径', [], { subject: 'NoTimeDeposit', sort: '新客群', note: '圈到 57,308 人' })];
    expect(bySubject([rule, relation, declared])).toEqual([
      { subject: 'NoTimeDeposit', title: '未持有定期存款的客户', sorts: '新客群，2 处', note: '圈到 57,308 人', changes: [rule, declared] },
      { subject: '关系', title: '关系', sorts: '改说明', note: '改了关系', changes: [relation] },
    ]);
  });

  test('说明和门槛一起改的，那一行先说门槛，不说版本', () => {
    const gate = { phrase: '月日均资产平均不低于', scale: 10_000, unit: '万元', before: 500_000, after: 600_000, people: null, quotes: [] };
    const [declared, rule] = [change('财富客户', null, { subject: 'AffluentCustomer' }), change('财富客户的口径', null, { subject: 'AffluentCustomer', sort: '改门槛', says: ['版本从 1 改成 2', '条件从 50 万改成 60 万'], gate })];
    expect(bySubject([declared, rule])).toMatchObject([{ title: '财富客户', sorts: '改说明，改门槛，2 处', note: '条件从 50 万改成 60 万' }]);
  });

  test('接下来该做的只有一样：先看动到人的，再一起通过，再启用', () => {
    const at = (changes: ReleaseChange[], more: Partial<Parameters<typeof nextOf>[0]> = {}) => nextOf({ changes, state: 'in_review', isMine: false, isNewer: true, ...more });
    const done = { ...rich, review: passed };
    expect(at([relation, rich])).toBe('口径');
    expect(at([relation, done])).toBe('rest');
    expect(at([done, { ...relation, review: passed }], { state: 'ready' })).toBe('activate');
    expect(at([done], { state: 'ready', isNewer: false })).toBeNull(); // 回滚不是该做的
    expect(at([relation, rich], { isMine: true })).toBeNull();
    expect(at([{ ...relation, review: { ...passed, verdict: 'returned', reason: '说法不对' } }, rich], { state: 'returned' })).toBeNull();
    expect(at([done], { state: 'running' })).toBeNull();
  });
});

describe('搜索', () => {
  const entries = entriesOf(ontology);
  const found = (query: string) => search(entries, query).map((h) => [h.label, h.kind, h.via]);

  test('名称、别的说法、代码里的名字、枚举的取值，都找得到', () => {
    expect(found('余额')).toEqual([['持有金额', '持有记录的属性', '余额']]);
    expect(found('Holding')[0]).toEqual(['持有记录', '类', 'Holding']);
    expect(found('转账')).toEqual([['转账', '交易种类的取值', null]]);
    expect(found('R-12')).toEqual([['养老理财体验周', '活动', 'R-12']]);
    expect(found('登记').map(([label]) => label)).toEqual(['登记联系', '登记谢绝营销']);
    expect(search(entries, '转账')[0]!.href).toBe('#/kind');
  });

  test('一模一样的在最前，开头一样的其次。没有写字、找不到都是空的', () => {
    expect(found('基金').map(([label]) => label).slice(0, 3)).toEqual(['基金', '基金客户', '基金定投']);
    expect(found('定期')[0]).toEqual(['定期存款', '类', null]);
    expect([found(''), found('   '), found('没有这个词')]).toEqual([[], [], []]);
  });
});

test('地址和打开的东西互相换得过来', () => {
  expect(placeOf('')).toEqual({ page: 'ontology', name: null });
  expect(placeOf(termAt('Holding'))).toEqual({ page: 'ontology', name: 'Holding' });
  expect(placeOf(termAt(UNCONNECTED))).toEqual({ page: 'ontology', name: 'unconnected' });
  expect([placeOf(impactAt('AffluentCustomer')), placeOf(impactAt(null))]).toEqual([{ page: 'ontology', name: 'AffluentCustomer', impact: true }, { page: 'ontology', name: null, impact: true }]);
  expect(placeOf(itemAt('functions', 'phone_contacts', { days: 30 }))).toEqual({ page: 'functions', group: 'functions', name: 'phone_contacts', params: { days: 30 } });
  expect(placeOf(itemAt('segments', 'PayrollCustomer'))).toEqual({ page: 'functions', group: 'segments', name: 'PayrollCustomer', params: {} });
  expect(placeOf('#/functions')).toEqual({ page: 'functions', group: null, name: null, params: {} });
  expect(placeOf('#/extraction')).toEqual({ page: 'extraction', name: null });
  expect(placeOf(candidateAt('documents:class:信用卡白金卡'))).toEqual({ page: 'extraction', name: 'documents:class:信用卡白金卡' });
  expect(placeOf('#/extraction/%E4%BF')).toEqual({ page: 'extraction', name: null }); // 地址抄了半截
  expect(placeOf(editAt('riskLevel'))).toEqual({ page: 'ontology', name: 'riskLevel', editing: true });
  expect(placeOf(editAt('rules/segments/affluent.yaml', 'AffluentCustomer'))).toEqual({ page: 'functions', group: 'segments', name: 'AffluentCustomer', params: {}, editing: true });
  expect(placeOf(editAt('functions/phone_contacts.yaml', 'phone_contacts'))).toMatchObject({ group: 'functions', name: 'phone_contacts', editing: true });
  expect([placeOf(releaseAt(9)), placeOf(releaseAt(WORKING))]).toEqual([{ page: 'releases', name: '9' }, { page: 'releases', name: 'working' }]);
  expect([nameOf('近 {days} 天电话触达次数'), nameOf('近 {days} 天电话触达次数', { days: 30 })]).toEqual(['近 N 天电话触达次数', '近 30 天电话触达次数']);
});
