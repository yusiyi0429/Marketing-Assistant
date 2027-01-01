// 本体平台的页面里不画东西的三块：图怎么摆、搜索、地址。
import { describe, expect, test } from 'vitest';
import type { Ontology } from '../../src/api.ts';
import { definitionsOf } from '../../src/platform/definitions.ts';
import { compileRules } from '../../src/rules/compile.ts';
import { generate } from '../../src/rules/generate.ts';
import { parseRules } from '../../src/rules/load.ts';
import { layoutOf, NAMED, PILL, textWidth, type Layout } from '../../web/src/ontology/layout.ts';
import { candidateAt, editAt, itemAt, nameOf, placeOf, releaseAt, termAt } from '../../web/src/ontology/places.ts';
import { entriesOf, search } from '../../web/src/ontology/search.ts';
import { readSemantics, readTree } from '../fixtures.ts';

const semantics = readSemantics();
const files = readTree('ontology', 'rules', 'functions', 'actions');
const { view } = definitionsOf(files, semantics, generate(compileRules(parseRules(files), semantics), semantics.vocabulary.enumValues, '2026-12-28').campaigns);
const ontology: Ontology = { release: 1, as_of: '2026-12-28', ...view, classes: view.classes.map((c) => ({ ...c, count: 123_456, connected: true, missed: null })), campaigns: view.campaigns.map((c) => ({ ...c, contactable: 4_924 })) };

describe('图怎么摆', () => {
  type Box = { name: string; left: number; right: number; top: number; bottom: number; round?: boolean };
  const boxesOf = ({ subject, segments, records, trees, named }: Layout): Box[] => [
    { name: '搜索框', left: 0, right: 320, top: 0, bottom: 44 },
    { name: subject.name, left: subject.x - subject.radius, right: subject.x + subject.radius, top: subject.y - subject.radius, bottom: subject.y + subject.radius, round: true },
    ...[...segments, ...records, ...named.pills].map((p) => ({ name: p.name, left: p.x - p.width / 2, right: p.x + p.width / 2, top: p.y - PILL / 2, bottom: p.y + PILL / 2 })),
    ...trees.map((t) => ({ name: t.name, left: t.x, right: t.x + t.width, top: t.y, bottom: t.y + t.height })),
  ];
  const labelsOf = ({ lines, members, named }: Layout): Box[] => [...lines, { relation: '客群', label: '客群', at: members.at }, { relation: NAMED, label: NAMED, at: named.at }].map(({ relation, label, at }) =>
    ({ name: relation, left: at.x - textWidth(label, 12) / 2, right: at.x + textWidth(label, 12) / 2, top: at.y - 8, bottom: at.y + 8 }));
  /** 客户是圆的，角上空着的不算压着。 */
  const inCircle = (p: Box, c: Box) => {
    const [x, y, r] = [(c.left + c.right) / 2, (c.top + c.bottom) / 2, (c.right - c.left) / 2];
    return Math.hypot(x - Math.max(p.left, Math.min(x, p.right)), y - Math.max(p.top, Math.min(y, p.bottom))) < r;
  };
  const overlap = (p: Box, q: Box) => (q.round ? inCircle(p, q) : p.round ? inCircle(q, p) : p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom);
  const clashes = (a: Box[], b: Box[]) => a.flatMap((p) => b.filter((q) => p !== q && overlap(p, q)).map((q) => `${p.name} 压着 ${q.name}`));

  /** 往后采纳了新的类：客群六个，只和客户有关系的记录五种。 */
  const grown: Ontology = {
    ...ontology,
    classes: [
      ...ontology.classes, ...['长辈客户', '高频消费客户', '活期闲钱客户'].map((label, i) => ({ ...ontology.classes.find((c) => c.name === 'PayrollCustomer')!, name: `Segment${i}`, label })),
      ...['投诉记录', '网点到访记录'].map((label, i) => ({ ...ontology.classes.find((c) => c.name === 'Contact')!, name: `Record${i}`, label })),
    ],
    relations: [...ontology.relations, ...[0, 1].map((i) => ({ ...ontology.relations.find((r) => r.name === 'feedbackOf')!, name: `recordOf${i}`, label: '记录的客户', of: `Record${i}` }))],
  };
  const SIZES = [856, 872, 920, 976, 984, 1_030, 1_080, 1_180, 1_300].flatMap((width) => [560, 640, 693, 804, 900, 1_000].map((height) => [width, height] as const));
  test.each([['现在的本体', ontology], ['多几个类', grown]] as const)('%s：窗口宽窄高矮，都不互相压着，也不出边', (_, o) => {
    for (const [width, height] of SIZES) {
      const layout = layoutOf(o, width, height);
      const [boxes, labels] = [boxesOf(layout), labelsOf(layout)];
      const what = `${width}×${height}`;
      expect(clashes(boxes, boxes), what).toEqual([]);
      expect(clashes(labels, boxes.filter((b) => b.name !== '搜索框')), what).toEqual([]);
      expect(clashes(labels, labels), what).toEqual([]);
      for (const b of [...boxes, ...labels]) expect(b.left >= 0 && b.right <= width + 1 && b.top >= 0 && b.bottom <= layout.height + 1, `${what} ${b.name} ${JSON.stringify(b)}`).toBe(true);
    }
  });

  /** 线上隔一小段取一点。直线的两个控制点就在线上。 */
  const pointsOf = (path: string) => {
    const n = path.match(/-?[\d.]+/g)!.map(Number);
    const [a, b, c, d] = n.length === 4 ? [n.slice(0, 2), n.slice(0, 2), n.slice(2), n.slice(2)] : [0, 2, 4, 6].map((i) => n.slice(i, i + 2));
    const on = (t: number, k: 0 | 1) => (1 - t) ** 3 * a![k]! + 3 * (1 - t) ** 2 * t * b![k]! + 3 * (1 - t) * t ** 2 * c![k]! + t ** 3 * d![k]!;
    return Array.from({ length: 101 }, (_, i) => [on(i / 100, 0), on(i / 100, 1)] as const);
  };
  test('说法不压着别的线，不然看不出说的是哪一条', () => {
    for (const [width, height] of SIZES.filter(([w]) => w >= 920)) {
      const layout = layoutOf(ontology, width, height);
      expect(labelsOf(layout).flatMap((l) => layout.lines.filter((line) => line.relation !== l.name && pointsOf(line.path).some(([x, y]) => x > l.left && x < l.right && y > l.top && y < l.bottom)).map((line) => `${l.name} 压着 ${line.relation}`)), `${width}×${height}`).toEqual([]);
    }
  });

  test('客群到客户的虚线不从哪枚记录后面穿过去', () => {
    for (const [width, height] of SIZES) {
      const { records, members } = layoutOf(ontology, width, height);
      const points = members.paths.flatMap(pointsOf);
      expect(records.filter((p) => points.some(([x, y]) => Math.abs(x - p.x) < p.width / 2 && Math.abs(y - p.y) < PILL / 2)).map((p) => p.name), `${width}×${height}`).toEqual([]);
    }
  });

  test('没有判定条件的不算客群，没有关系的不围着客户，都排在最下面', () => {
    const { segments, records, named } = layoutOf(ontology, 984, 804);
    expect(segments.map((s) => s.name).sort()).toEqual(['AffluentCustomer', 'NearMaturityTimeDepositCustomer', 'PayrollCustomer']);
    expect(records.map((r) => r.name)).not.toContain('CardSpendingCredit');
    expect(named.pills.map((p) => p.name)).toEqual(expect.arrayContaining(['YoungCustomer', 'HighFrequencySpender', 'CardSpendingCredit']));
    expect(entriesOf(ontology).filter((e) => e.kind === '客群').map((e) => e.name).sort()).toEqual(segments.map((s) => s.name).sort());
  });

  test('一个类、一条关系都不少。一列有正反两个说法的只画一条', () => {
    const { subject, segments, records, trees, lines, named } = layoutOf(ontology, 984, 804);
    const placed = [subject.name, ...segments.map((s) => s.name), ...records.map((r) => r.name), ...named.pills.map((p) => p.name), ...trees.flatMap((t) => [t.name, ...t.rows.map((r) => r.name)])];
    expect(placed.sort()).toEqual(ontology.classes.map((c) => c.name).sort());
    expect(lines.map((l) => l.relation).sort()).toEqual(['aboutCampaign', 'answerAbout', 'appliesTo', 'appointmentAbout', 'appointmentOf', 'contactableFor', 'feedbackOf', 'hasAnswer', 'hasContact', 'hasMonthlyAsset', 'hasTransaction', 'holds', 'inquiryAbout', 'inquiryOf', 'managedBy', 'ofProduct', 'suitableFor']);
    expect(trees.map((t) => t.rows.map((r) => [r.name, r.depth]).slice(0, 4))).toEqual([
      [['DemandDeposit', 0], ['TimeDeposit', 0], ['LumpSumDeposit', 1], ['InstallmentDeposit', 1]], [['WealthCampaign', 0], ['PensionCampaign', 1], ['FundCampaign', 1], ['DepositCampaign', 0]],
    ]);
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
  expect(placeOf(itemAt('functions', 'phone_contacts', { days: 30 }))).toEqual({ page: 'functions', group: 'functions', name: 'phone_contacts', params: { days: 30 } });
  expect(placeOf(itemAt('segments', 'PayrollCustomer'))).toEqual({ page: 'functions', group: 'segments', name: 'PayrollCustomer', params: {} });
  expect(placeOf('#/functions')).toEqual({ page: 'functions', group: null, name: null, params: {} });
  expect(placeOf('#/extraction')).toEqual({ page: 'extraction', name: null });
  expect(placeOf(candidateAt('documents:class:信用卡白金卡'))).toEqual({ page: 'extraction', name: 'documents:class:信用卡白金卡' });
  expect(placeOf('#/extraction/%E4%BF')).toEqual({ page: 'extraction', name: null }); // 地址抄了半截
  expect(placeOf(editAt('riskLevel'))).toEqual({ page: 'ontology', name: 'riskLevel', editing: true });
  expect(placeOf(editAt('rules/segments/affluent.yaml', 'AffluentCustomer'))).toEqual({ page: 'functions', group: 'segments', name: 'AffluentCustomer', params: {}, editing: true });
  expect(placeOf(editAt('functions/phone_contacts.yaml', 'phone_contacts'))).toMatchObject({ group: 'functions', name: 'phone_contacts', editing: true });
  expect(placeOf(releaseAt(9))).toEqual({ page: 'releases', name: '9' });
  expect([nameOf('近 {days} 天电话触达次数'), nameOf('近 {days} 天电话触达次数', { days: 30 })]).toEqual(['近 N 天电话触达次数', '近 30 天电话触达次数']);
});
