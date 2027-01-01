// 正在运行的发布里定义了什么：类、属性、关系、函数、策略、活动、动作，各自写在哪里、用在哪里。
// 只看发布里的文件和语义层，不查业务数据。约定见实施计划第 12.5 节。
import { parse } from 'yaml';
import { compileActions, KINDS, type Action, type Value } from '../actions/compile.ts';
import type { Definition, FunctionCall, Ontology, OntologyCampaign, OntologyClass, Usage } from '../api.ts';
import { compileRules, type Compiled } from '../rules/compile.ts';
import { callsIn } from '../rules/functions.ts';
import { INFERRED, topLevel, type ManifestCampaign } from '../rules/generate.ts';
import { parseRules } from '../rules/load.ts';
import { labelOf, readback } from '../rules/readback.ts';
import type { Comparison, Condition, Group } from '../rules/schema.ts';
import type { Aggregated, Node, Records } from '../rules/tree.ts';
import { columnOf } from '../semantic/bindings.ts';
import type { Semantics } from '../semantic/semantics.ts';
import type { ClassTerm, PropertyTerm } from '../semantic/vocabulary.ts';
import { gateOf } from './gate.ts';

type Files = Record<string, string>;

/** 引用函数的一处，连同编译好的那一条。策略的已经取反成准入条件。 */
export type CallSite = FunctionCall & { function: string; node: Aggregated };

export type Definitions = {
  compiled: Compiled;
  sites: CallSite[];
  /** 条数、人数、接没接数据要查业务数据，另外再填。tables 和 flow 里没接数据的类也还在。 */
  view: Omit<Ontology, 'release' | 'as_of' | 'classes' | 'campaigns'> & { classes: Omit<OntologyClass, 'count' | 'connected' | 'missed'>[]; campaigns: Omit<OntologyCampaign, 'contactable'>[] };
};

const TYPE_WORDS: Record<string, string> = { 'xsd:integer': '整数', 'xsd:decimal': '数字', 'xsd:date': '日期', 'xsd:time': '时间', 'xsd:dateTime': '日期和时间', 'xsd:boolean': '是或否', 'xsd:string': '文字' };

/** 一条条件用到的类、属性、关系。客群连同它的定义一起算。 */
export function* termsIn(node: Node): Generator<string> {
  const ofProperty = (p: PropertyTerm) => [p.name, p.derived?.from, p.domain].filter((name) => name != null);
  function* ofRecords({ link, record, where }: Records): Generator<string> {
    yield* [link.name, link.inverseOf ?? link.name, record.name];
    yield* termsIn(where);
  }
  switch (node.kind) {
    case 'all':
    case 'any': for (const item of node.items) yield* termsIn(item); break;
    case 'compare': yield* ofProperty(node.property); break;
    case 'class': yield* [node.property.name, node.property.range!, ...node.class.descendants]; break; // 说到定期存款，整存整取也算
    case 'about': yield* [node.property.name, node.property.range!, ...(node.label === null ? [] : [node.campaign])]; break; // 正在判断的那一个不算谁用到了谁
    case 'member': yield node.segment.name; yield* termsIn(node.definition); break;
    case 'exists': yield* ofRecords(node); break;
    case 'aggregate': yield* ofRecords(node); if (node.property) yield* ofProperty(node.property);
  }
}

/** 一条条件直接用到的类、换算和客群。called 里的几条原来是引用函数的，它们用到的是函数，不往里看。 */
function* sourcesOf(node: Node, called: Set<Node>): Generator<string> {
  const ofProperty = ({ name, domain, derived }: PropertyTerm) => (derived ? name : domain!);
  if (called.has(node)) return;
  switch (node.kind) {
    case 'all':
    case 'any': for (const item of node.items) yield* sourcesOf(item, called); break;
    case 'compare': yield ofProperty(node.property); break;
    case 'class': yield* [node.property.range!, ...node.class.descendants]; break;
    case 'about': break; // 看的是对它答复过什么，它自己的定义改了，圈的人不变
    case 'member': yield node.segment.name; break;
    case 'exists': yield node.record.name; yield* sourcesOf(node.where, called); break;
    case 'aggregate': yield node.record.name; yield* sourcesOf(node.where, called); if (node.property) yield ofProperty(node.property);
  }
}

/** 本体文件里声明一个名字的那一句：从行首写起，写到句点。 */
function declaration(files: Files, name: string): Definition | null {
  for (const file of ['ontology/bank.ttl', 'ontology/campaigns.ttl']) {
    const lines = (files[file] ?? '').split('\n');
    const start = lines.findIndex((line) => line.startsWith(`:${name} `));
    if (start < 0) continue;
    const length = lines.slice(start).findIndex((line) => /\s\.\s*$/.test(line)) + 1;
    return { file, line: start + 1, text: lines.slice(start, start + (length || 1)).join('\n') };
  }
  return null;
}
const whole = (files: Files, file: string): Definition => ({ file, line: 1, text: files[file]!.trimEnd() });

/** 门槛取自活动的，每个活动不一样，说成“活动的最低风险等级”。 */
function unfilled(node: Node, written: Condition | Group, labelOfFact: (name: string) => string): Node {
  if (node.kind === 'all' || node.kind === 'any') {
    const items = 'all' in written ? written.all : (written as { any: Condition[] }).any;
    return { ...node, items: node.items.map((item, i) => unfilled(item, items[i]!, labelOfFact)) };
  }
  const from = (written as Comparison).value_from;
  if (node.kind !== 'compare' || from === undefined) return node;
  return { ...node, value: `活动的${labelOfFact(from.slice('campaign.'.length))}`, property: { ...node.property, unit: null } };
}

/** 照着位置找到编译好的那一条。编译和取反都不改先后。 */
const nodeAt = (root: Node, path: (string | number)[]): Node =>
  path.filter((step) => typeof step === 'number').reduce((node, i) => (node as Extract<Node, { items: Node[] }>).items[i]!, root);

/** campaigns 是给这个发布生成的清单，活动的每个条件都在里面。 */
export function definitionsOf(files: Files, semantics: Semantics, campaigns: ManifestCampaign[]): Definitions {
  const { vocabulary: { classes, properties, enumValues }, bindings, constraints } = semantics;
  const rules = parseRules(files);
  const compiled = compileRules(rules, semantics);
  const actions = compileActions(files, semantics);
  const say = (node: Node) => readback(node, enumValues);
  /** 每条策略挑一个活动的来看，别的活动只差门槛。 */
  const admissions = new Map(compiled.campaigns.flatMap((c) => c.policies.map((p) => [p.policy.name, p.admission] as const)).reverse());

  // ---------- 用在哪里 ----------

  const users = new Map<string, Record<keyof Usage, Set<string>>>();
  function note(terms: Iterable<string>, kind: keyof Usage, user: string): void {
    for (const term of terms) {
      if (!users.has(term)) users.set(term, { functions: new Set(), segments: new Set(), policies: new Set(), campaigns: new Set(), actions: new Set() });
      users.get(term)![kind].add(user);
    }
  }
  const computed = compiled.functions.map(({ rule, at }): { name: string; node: Aggregated } => {
    const least = Object.fromEntries(Object.entries(rule.params ?? {}).map(([param, { min }]) => [param, min]));
    return { name: rule.function, node: { kind: 'aggregate', ...at(least), op: '>=', value: 0, missing: 'fail' } };
  });
  for (const { name, node } of computed) note(['Customer', ...termsIn(node)], 'functions', name);
  for (const { segment, definition } of compiled.segments) note(['Customer', ...termsIn(definition)], 'segments', segment.name);
  for (const { campaign, eligibility } of compiled.campaigns) {
    note(['Customer', ...termsIn(eligibility), ...INFERRED, ...classes.get(campaign.class)!.ancestors], 'campaigns', campaign.name);
  }
  for (const { rule } of rules.policies) {
    const facts = [...JSON.stringify(rule.unless).matchAll(/"value_from":"campaign\.(\w+)"/g)].map((m) => m[1]!);
    const admission = admissions.get(rule.policy);
    note(['Customer', ...(admission ? termsIn(admission) : []), 'Policy', 'appliesTo', ...facts, ...classes.get(rule.applies_to)!.descendants], 'policies', rule.policy);
  }
  for (const { action, effects } of actions) for (const e of effects) note([e.class, ...e.set.map((s) => s.property)], 'actions', action);

  const order = [...files['ontology/bank.ttl']!.matchAll(/^:(\w+) /gm), ...files['ontology/campaigns.ttl']!.matchAll(/^:(\w+) /gm)].map((m) => m[1]!);
  /** 照本体文件里写的先后。 */
  const inOrder = <T extends { name: string }>(terms: T[]): T[] => terms.toSorted((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
  const usageOf = (...terms: string[]): Usage => {
    const named = (kind: keyof Usage) => {
      const found = new Set(terms.flatMap((term) => [...users.get(term)?.[kind] ?? []]));
      return inOrder([...found].map((name) => ({ name }))).map(({ name }) => name);
    };
    return { functions: named('functions'), segments: named('segments'), policies: named('policies'), campaigns: named('campaigns'), actions: named('actions') };
  };

  // ---------- 引用函数的每一处 ----------

  const sites = inOrder([
    ...compiled.segments.map((s) => ({ kind: 'segment' as const, name: s.segment.name, file: s.segment.definedIn!, root: s.definition })),
    ...semantics.policies.flatMap((p) => (admissions.has(p.name) ? [{ kind: 'policy' as const, name: p.name, file: p.definedIn, root: admissions.get(p.name)! }] : [])),
    ...compiled.campaigns.map((c) => ({ kind: 'campaign' as const, name: c.campaign.name, file: c.campaign.definedIn, root: c.eligibility })),
  ]).flatMap(({ file, root, ...where }) => [...callsIn(parse(files[file]!))].map(({ path, call }): CallSite => {
    const node = nodeAt(root, path) as Aggregated;
    return { ...where, function: call.function, params: (call.with ?? {}) as Record<string, number>, text: say(node), node };
  }));

  // ---------- 改了会动到谁，一步一步的 ----------

  const flow = new Map<string, Ontology['flow'][number]>();
  function link(sources: Iterable<string>, to: string): void {
    for (const from of sources) flow.set(`${from} ${to}`, { from, to });
  }
  const called = new Set<Node>(sites.map((s) => s.node));
  for (const { name, domain, derived } of properties.values()) if (derived) link([domain!], name);
  for (const { name, node } of computed) link(sourcesOf(node, called), name);
  for (const { segment, definition } of compiled.segments) link(sourcesOf(definition, called), segment.name);
  for (const [name, admission] of admissions) link(sourcesOf(admission, called), name);
  for (const { campaign, rule, eligibility } of compiled.campaigns) link([...sourcesOf(eligibility, called), ...(rule.order ? [rule.order.function] : [])], campaign.name);
  for (const s of sites) link([s.function], s.name);
  for (const { rule } of rules.policies) for (const campaign of usageOf(rule.applies_to).campaigns) link([rule.policy], campaign);

  // ---------- 出处 ----------

  function sourceOfClass({ name, ancestors, definedIn }: ClassTerm): string {
    const own = bindings.find((b) => b.class === name);
    const typed = bindings.find((b) => b.classColumn !== null && ancestors.includes(b.class));
    if (own) return `表 ${own.table}`;
    if (definedIn !== null) return '由规则推出';
    if (typed) return `${typed.table}.${typed.classColumn}`;
    return ['Campaign', 'Policy'].some((root) => ancestors.includes(root)) ? 'ontology/campaigns.ttl' : '没有数据';
  }
  function sourceOf({ name, inverseOf, derived, domain }: PropertyTerm): string {
    if (derived) return `由${properties.get(derived.from)!.label}换算`;
    for (const b of bindings) {
      const column = columnOf(b, inverseOf ?? name);
      if (column !== null) return `${b.table}.${column}`;
    }
    if (INFERRED.some((relation) => relation === name)) return '由规则推出';
    return ['Campaign', 'Policy'].includes(domain!) ? 'ontology/campaigns.ttl' : '没有数据';
  }
  function limitsOf(p: PropertyTerm): string[] {
    const found = constraints.find((c) => c.class === p.domain && c.property === p.name);
    if (!found) return [];
    const { min, max } = found;
    const range = min !== null && max !== null ? `${min} 到 ${max}` : min !== null ? `不小于 ${min}` : max !== null ? `不大于 ${max}` : null;
    return [found.required ? '必填' : '可以是空的', ...(range === null ? [] : [range])];
  }

  /** 产品的下级数持有的笔数，活动类数活动的个数，别的数实例。 */
  function unitOf({ name, unit, ancestors }: ClassTerm): string {
    if (ancestors.includes('Campaign')) return '个活动';
    if (ancestors.includes('Product') && name !== 'Product') return `${classes.get('Holding')?.unit ?? '笔'}持有`;
    return unit ?? (ancestors.includes('Customer') ? '人' : '个');
  }

  const own = [...properties.values()];
  const common = (t: ClassTerm | PropertyTerm) => ({ name: t.name, label: t.label, comment: t.comment, synonyms: t.synonyms, definition: declaration(files, t.name), usage: usageOf(t.name) });
  const definitionOf = new Map(compiled.segments.map((s) => [s.segment.name, s.definition]));

  /** 一项要写的值，说成中文。 */
  function saidValue(value: Value, property: PropertyTerm, action: Action): string {
    if ('literal' in value) return typeof value.literal === 'boolean' ? (value.literal ? '是' : '否') : labelOf(property, value.literal, enumValues);
    if ('from' in value) {
      return {
        customer: '这位客户', call: '这次谈话', today: '基准日', kind: '这次谈话是哪一种',
        'needs.amount': '这次谈话里填的多少钱', 'needs.needed_in': '这次谈话里填的多久要用', 'needs.fluctuation': '这次谈话里填的能接受的波动',
      }[value.from];
    }
    const { label } = action.params.find((p) => p.name === value.param)!;
    return value.part === undefined || value.part === 'id' ? label : `${label}的口径${value.part === 'rule' ? '编号' : '版本'}`;
  }

  return {
    compiled, sites,
    view: {
      classes: inOrder([...classes.values()].map((c) => {
        const definition = definitionOf.get(c.name);
        return {
          ...common(c), parent: c.ancestors.find((a) => a !== c.name && classes.get(a)!.ancestors.length === c.ancestors.length - 1) ?? null,
          source: sourceOfClass(c), unit: unitOf(c),
          conditions: definition ? topLevel(definition).map(say) : [], gate: definition ? gateOf(definition, enumValues) : null,
          ...(definition && { definition: whole(files, c.definedIn!) }),
        };
      })),
      properties: inOrder(own.filter((p) => p.kind === 'data').map((p) => ({
        ...common(p), of: p.domain!, type: TYPE_WORDS[p.range ?? 'xsd:string']!, unit: p.unit, limits: limitsOf(p), source: sourceOf(p),
        values: inOrder(enumValues.filter((e) => e.property === p.name)).map(({ name, code, label, comment }) => ({ name, code, label, comment })),
        derivedFrom: p.derived?.from ?? null,
      }))),
      // appliesTo 和 notAlongside 没有写指向哪个类：它们指向活动类本身，不是某个活动
      relations: inOrder(own.filter((p) => p.kind === 'object').map((p) => {
        const inverse = p.inverseOf ?? own.find((other) => other.inverseOf === p.name)?.name ?? null;
        // 正反两个方向是同一列，用到一个就是用到另一个
        return { ...common(p), of: p.domain!, to: p.range ?? 'Campaign', source: sourceOf(p), inverse, usage: usageOf(p.name, ...(inverse === null ? [] : [inverse])) };
      })),
      functions: compiled.functions.map(({ rule }) => {
        const calls = sites.filter((s) => s.function === rule.function).map(({ kind, name, params, text }) => ({ kind, name, params, text }));
        const times = (c: FunctionCall) => calls.filter((other) => JSON.stringify(other.params) === JSON.stringify(c.params)).length;
        const params = Object.entries(rule.params ?? {}).map(([name, { label, min, max }]) => ({ name, label, min, max }));
        return {
          name: rule.function, label: rule.label, comment: rule.description, params, calls, definition: whole(files, `functions/${rule.function}.yaml`),
          initial: calls.toSorted((a, b) => times(b) - times(a))[0]?.params ?? Object.fromEntries(params.map((p) => [p.name, p.max])),
        };
      }).sort((a, b) => b.calls.length - a.calls.length),
      policies: inOrder(rules.policies.map(({ file, rule }) => {
        const { label } = semantics.policies.find((p) => p.name === rule.policy)!;
        const admission = admissions.get(rule.policy);
        return {
          name: rule.policy, label, comment: null, appliesTo: rule.applies_to, layer: rule.layer ?? null, definition: whole(files, file),
          conditions: admission ? topLevel(unfilled(admission, rule.unless, (name) => properties.get(name)!.label)).map(say) : [],
          campaigns: usageOf(rule.applies_to).campaigns,
        };
      })),
      campaigns: inOrder(campaigns.map((c) => {
        const { definedIn, class: cls, benefit } = semantics.campaigns.find((k) => k.name === c.campaign)!;
        return {
          name: c.campaign, label: c.label, comment: benefit, class: cls, rule: c.rule, version: c.version, effective: c.effective, definition: whole(files, definedIn),
          conditions: c.conditions.map(({ layer, text, source, quote }) => ({ layer, text, source, quote })), usage: usageOf(c.campaign),
        };
      })),
      actions: actions.map((a) => ({
        name: a.action, label: a.label, comment: a.description, assistant: a.assistant, definition: whole(files, `actions/${a.action}.yaml`),
        params: a.params.map((p) => ({ label: p.label, optional: p.optional, choices: p.type === 'choice' ? p.choices.map((c) => c.label) : [] })),
        requires: [...(a.kind ? [`不是${KINDS[a.kind]}`] : []), ...a.requires.map((r) => r.message)],
        writes: a.effects.map((e) => ({
          kind: e.kind, class: e.class, when: a.params.find((p) => p.name === e.when)?.label ?? null,
          set: e.set.map(({ property, column, value }) => ({ property, column: `${e.table}.${column}`, value: saidValue(value, properties.get(property)!, a) })),
        })),
        // 新增一条记录，读这类记录的都算；改一个属性，只算读这个属性的
        readers: { ...usageOf(...a.effects.flatMap((e) => (e.kind === 'create' ? [e.class] : e.set.map((s) => s.property)))), actions: [] },
      })),
      // 具体类名取自一列的，下级都可能有
      tables: bindings.map((b) => ({ name: b.table, classes: inOrder([...classes.values()].filter((c) => (b.classColumn === null ? c.name === b.class : c.ancestors.includes(b.class)))).map((c) => c.name) })),
      flow: [...flow.values()],
    },
  };
}
