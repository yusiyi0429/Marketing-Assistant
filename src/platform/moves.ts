// 发布里的每一处改动会动到哪些客群和活动，提交时各算各的人数。宁可多说，不能把动到人的说成不动到人。
// 约定见实施计划第 16 节 M7 的“发布怎么走”。
import { parseDocument } from 'yaml';
import type { CountChange, GateChange, SegmentChange } from '../api.ts';
import type { ActiveRun, Files } from '../engine/release.ts';
import { MAPPING, readMaps } from '../extract/ontology-text.ts';
import { holds } from '../rules/fold.ts';
import { withoutQuotes } from '../rules/functions.ts';
import type { Node } from '../rules/tree.ts';
import type { Semantics } from '../semantic/semantics.ts';
import type { ClassTerm, PropertyTerm } from '../semantic/vocabulary.ts';
import { customersFrom } from '../sparql.ts';
import type { Definitions } from './definitions.ts';
import { gateIn, gateOf, isWhole, pathOfGate, type Gated } from './gate.ts';
import { quotesOf, roundStep, stepOf, tidy, valuesIn } from './sweep.ts';

/** 一份文件编译出来的样子。 */
export type Reading = Pick<Definitions, 'compiled' | 'view'> & { files: Files; semantics: Semantics };
export type Readings<R = Reading> = { before: R | null; after: R | null };

/** 提交时算的。people 是只挪了门槛的客群，离开或者进来的人。 */
export type Counted = { campaigns: CountChange[]; segments: SegmentChange[]; people: Record<string, GateChange['people']> };
/** 库里存的。2027-01-01 以前是一个数组，只有活动的。 */
export function countedFrom(stored: Counted | CountChange[] | null): { campaigns: CountChange[] | null; counted: Counted | null } {
  return Array.isArray(stored) ? { campaigns: stored, counted: null } : { campaigns: stored?.campaigns ?? null, counted: stored };
}

// ---------- 动到谁 ----------

/** 一项改了会影响谁：谁也不影响，用到它的，或者说不准。 */
export type Weight = 'nobody' | 'users' | 'anyone';

/** 人数真的变了的客群和活动。新加的客群原来没有人，不算；用到它的活动算。 */
export const movedIn = ({ campaigns, segments }: Counted): string[] => [
  ...segments.filter((s) => s.before !== null && s.added + s.removed > 0).map((s) => s.segment), ...campaigns.filter((c) => c.added + c.removed > 0).map((c) => c.campaign),
];

// 圈人用到的是类里有哪些记录，Ontop 又照声明推理，所以一句声明也会动到用它旁边那个类的人

/** 类的声明把它的记录归进哪些上级。客群本来就是客户，产品的下级本来就是产品，这些不算。 */
function aboveOf({ name, ancestors, definedIn }: ClassTerm, { semantics: { bindings, vocabulary: { classes } } }: Reading): string[] {
  const above = ancestors.filter((a) => a !== name);
  if (bindings.some((b) => b.class === name)) return above;
  const root = definedIn !== null ? 'Customer' : bindings.find((b) => b.classColumn !== null && ancestors.includes(b.class))?.class;
  return root === undefined ? [] : above.filter((a) => !classes.get(root)!.ancestors.includes(a));
}
/** 属性的声明会把记录多归进哪些类：它的一头写的类，不是绑定里那一头的类，也不是那个类的上级。 */
function typedBy({ name, inverseOf, domain, range, kind }: PropertyTerm, { files, semantics: { bindings, vocabulary: { classes } } }: Reading): string[] {
  const source = inverseOf ?? name;
  const binding = bindings.find((b) => b.columns.has(source) || b.links.has(source));
  if (!binding) return [];
  const bare = (template = '') => template.replace(/\{\w+\}/, '{}');
  const target = readMaps(files[MAPPING]!).find((m) => bare(m.template) === bare(binding.links.get(source)));
  const ends = [binding.class, target?.class];
  const [subject, object] = inverseOf === null ? ends : ends.reverse();
  const isOther = (declared: string | null, actual: string | undefined): declared is string => declared !== null && !classes.get(actual ?? '')?.ancestors.includes(declared);
  return [...(isOther(domain, subject) ? [domain] : []), ...(kind === 'object' && isOther(range, object) ? [range] : [])];
}

/** 改了这个名字的定义，一步一步会影响到谁。这份文件里没有它的是空的。 */
function reachOf(name: string, reading: Reading): Set<string> | null {
  const { view, semantics: { vocabulary: { classes, properties, enumValues } } } = reading;
  const usages = new Map([...view.classes, ...view.properties, ...view.relations].map((t) => [t.name, t.usage]));
  const valueOf = enumValues.filter((e) => e.name === name).map((e) => e.property);
  if (!usages.has(name) && valueOf.length === 0 && ![...view.functions, ...view.policies, ...view.campaigns].some((t) => t.name === name)) return null;
  const [own, property] = [classes.get(name), properties.get(name)];
  const reached = new Set([name, ...valueOf, ...(own ? aboveOf(own, reading) : []), ...(property ? typedBy(property, reading) : [])].flatMap((term) => {
    const usage = usages.get(term);
    return [term, ...(usage ? [...usage.functions, ...usage.segments, ...usage.policies, ...usage.campaigns] : [])];
  }));
  for (const from of reached) for (const f of view.flow) if (f.from === from) reached.add(f.to); // 边走边加，加进来的也会走到
  return reached;
}

/** 每一处改动各动到了谁。改前改后两份都要看：去掉的只在原来的里，新加的只在后来的里。 */
export function movesOf(changes: { subject: string; weight: Weight }[], moved: string[], { before, after }: Readings): string[][] {
  const moves = changes.map(({ subject, weight }) => {
    if (weight === 'nobody') return [];
    if (weight === 'anyone' || before === null || after === null) return moved;
    const reached = [reachOf(subject, before), reachOf(subject, after)].filter((r) => r !== null);
    return reached.length === 0 ? moved : moved.filter((name) => reached.some((r) => r.has(name)));
  });
  // 没有哪一处认领的，凡是有可能的都写上；看上去都没有可能，就是哪里看漏了，全部写上
  const unclaimed = new Set(moved).difference(new Set(moves.flat()));
  const isAnyPossible = changes.some((c) => c.weight !== 'nobody');
  return moves.map((own, i) => (isAnyPossible && changes[i]!.weight === 'nobody' ? own : moved.filter((name) => own.includes(name) || unclaimed.has(name))));
}

// ---------- 只挪了门槛的 ----------

type Move = { definition: Node; node: Gated; value: number };
/** 一个客群改前改后只差门槛那一个数。不是这样的返回空。 */
function gateMove(segment: string, { before, after }: Readings): { from: Move; to: Move } | null {
  const [from, to] = [before, after].map((reading) => {
    const found = reading?.compiled.segments.find((s) => s.segment.name === segment);
    const gate = found && gateIn(found.definition);
    if (!found || !gate) return null;
    const text = reading!.files[found.segment.definedIn!]!;
    const written = parseDocument(text);
    written.setIn(pathOfGate(text, found.definition), null);
    return { definition: found.definition, node: gate.node, value: gate.node.value, rest: JSON.stringify(withoutQuotes(written.toJS().when)) };
  });
  return from && to && from.rest === to.rest && from.value !== to.value ? { from, to } : null;
}

export function gateChangeOf(segment: string, readings: Readings, counted: Counted | null): GateChange | null {
  const move = gateMove(segment, readings);
  if (!move) return null;
  const { value: before, ...gate } = gateOf(move.from.definition, readings.before!.semantics.vocabulary.enumValues)!;
  return {
    ...gate, before, after: move.to.value, people: counted?.people[segment] ?? null,
    quotes: quotesOf(readings.after!.compiled, segment, { ...gate, value: before }),
  };
}

/** 从 from 到 to 分几档，一档宽 step，两头到新旧门槛为止。挪得很远的，一档宽一些。 */
export function binsOf(op: Gated['op'], step: number, [from, to]: [number, number], values: number[]): NonNullable<GateChange['people']>['bins'] {
  const width = (to - from) / step > 24 ? roundStep((to - from) / 12) : step;
  const edges = [from];
  for (let n = Math.floor(tidy(from / width)) + 1; tidy(n * width) < to; n++) edges.push(tidy(n * width));
  // 正好等于门槛的算在哪一边，和条件的写法一样
  const isLowEnd = op === '>=' || op === '<';
  return edges.map((low, i) => {
    const high = edges[i + 1] ?? to;
    return { from: low, to: high, count: values.filter((v) => (isLowEnd ? v >= low && v < high : v > low && v <= high)).length };
  });
}

// ---------- 提交时算 ----------

/** 每个客群改前改后各有几位；只挪了门槛的，走的和来的人照他们的数分档。 */
export async function segmentChanges(before: ActiveRun, after: ActiveRun, readings: { before: Reading; after: Reading }): Promise<Pick<Counted, 'segments' | 'people'>> {
  const [old, now] = [readings.before, readings.after].map(({ compiled }) => new Map(compiled.segments.map(({ segment }) => [segment.name, segment.label])));
  const members = async (run: ActiveRun, has: Map<string, string>, segment: string) => new Set(
    has.has(segment) ? await customersFrom(run.endpoint, `SELECT DISTINCT ?c WHERE { ?c a :${segment} }`) : []);
  const done: Pick<Counted, 'segments' | 'people'> = { segments: [], people: {} };
  for (const [segment, label] of new Map([...old!, ...now!])) {
    const [was, is] = await Promise.all([members(before, old!, segment), members(after, now!, segment)]);
    const [added, removed] = [is.difference(was), was.difference(is)];
    done.segments.push({ segment, label, before: old!.has(segment) ? was.size : null, after: is.size, added: added.size, removed: removed.size });
    const move = gateMove(segment, readings);
    if (move) done.people[segment] = await peopleOf(before, move, { added, removed });
  }
  return done;
}

async function peopleOf(run: ActiveRun, { from: { definition, node, value: old }, to: { value: now } }: { from: Move; to: Move }, { added, removed }: Record<'added' | 'removed', Set<string>>): Promise<GateChange['people']> {
  const passes = (value: number, gate: number) => holds({ op: node.op, value: gate }, value);
  const moved = [...await valuesIn(run, definition)].filter(([, value]) => passes(value, old) !== passes(value, now));
  const side = (node.op === '>=' || node.op === '>') === now > old ? 'left' : 'joined';
  const [own, others] = side === 'left' ? [removed, added] : [added, removed];
  // 照数算的和引擎圈的对不上，就是还有别的改动也动到了这个客群，分不清谁是因为门槛
  if (others.size > 0 || own.size !== moved.length || moved.some(([id]) => !own.has(id))) return null;
  const ends: [number, number] = old < now ? [old, now] : [now, old];
  return { side, count: moved.length, bins: binsOf(node.op, stepOf(old, isWhole(node)), ends, moved.map(([, value]) => value)) };
}
