// 第 8.1 节的检查，顺带把口径编译成条件树：查到一个名字，就换成本体里的条目。
// 有一处不对就不给结果，而是把全部问题一起抛出（RuleProblems）。
import { isDeepStrictEqual } from 'node:util';
import { assertDate } from '../dates.ts';
import { boundNames, hasData } from '../semantic/bindings.ts';
import type { Campaign, Policy } from '../semantic/campaigns.ts';
import type { Constraint } from '../semantic/constraints.ts';
import type { Semantics } from '../semantic/semantics.ts';
import type { ClassTerm, PropertyTerm } from '../semantic/vocabulary.ts';
import { fill, type Tally } from './functions.ts';
import { RuleProblems, type Problem, type RuleFile, type RuleSet } from './load.ts';
import {
  AGGREGATES,
  type Aggregate, type CampaignRule, type Comparison, type Condition, type FunctionRule, type Group, type Linked, type Path, type PolicyRule, type Scalar,
} from './schema.ts';
import { negate, type Compared, type Node, type Records, type Tallied } from './tree.ts';

export type CompiledCampaign = {
  campaign: Campaign;
  rule: CampaignRule;
  eligibility: Node;
  /** 继承到的策略，已经从排除条件取反成准入条件。 */
  policies: { policy: Policy; layer: PolicyRule['layer']; waivedBy: PolicyRule['waived_by']; admission: Node }[];
  /** 名单照哪个数从大到小排，label 是它的中文名。没有写的是空的。 */
  order: { label: string; tally: Tallied } | null;
  /** 不能和哪些活动在同一通里讲。有一方写着就算，所以两边都有对方。 */
  apartFrom: string[];
};
export type Compiled = {
  segments: { segment: ClassTerm; definition: Node }[];
  campaigns: CompiledCampaign[];
  /** 函数填上参数才能编译。取值在不在范围里，由调用的人先核对。 */
  functions: { rule: FunctionRule; at: (values: Record<string, number>) => Tallied }[];
};

type Scope = {
  file: RuleFile<unknown>;
  /** 当前对象属于哪个类。 */
  object: ClassTerm;
  /** 在 where 里面，当前对象是一条关联记录。 */
  nested: boolean;
  /** value_from 从哪个活动取值。只有策略有。 */
  campaign: Campaign | null;
};

const isDate = (v: Scalar) => {
  try {
    return assertDate(String(v)) === v;
  } catch {
    return false;
  }
};
export const TYPES: Record<string, { name: string; accepts: (v: Scalar) => boolean; ordered: boolean }> = {
  'xsd:integer': { name: '整数', accepts: (v) => Number.isInteger(v), ordered: true },
  'xsd:decimal': { name: '数字', accepts: (v) => typeof v === 'number', ordered: true },
  'xsd:date': { name: 'YYYY-MM-DD 格式的日期', accepts: isDate, ordered: true },
  'xsd:boolean': { name: 'true 或 false', accepts: (v) => typeof v === 'boolean', ordered: false },
  'xsd:string': { name: '字符串', accepts: (v) => typeof v === 'string', ordered: false },
};

/** 一个属性能取哪些值：枚举，或者上下限。 */
type Allowed = Pick<Constraint, 'oneOf' | 'min' | 'max'>;

/** 按基准日折算的属性，往前往后最多推一千年。再远就算不出合法的日期，数据库会报错。 */
const FARTHEST = { yearsSince: 1000, monthsSince: 12_000, daysSince: 365_000, daysUntil: 365_000 };

const ONLY_IN_POLICY = 'value_from 只能用在策略里';
const ONLY_WITH_CAMPAIGN = 'campaign 是正在判断的那个活动，只能和指向活动的属性比。要用它的一项事实，写成 campaign.<属性>';
const UNDOCUMENTED = '只有活动口径能写 quote，这里没有可以核对的文档';

/** 比较引文之前把连续的空白压成一个空格。 */
export const squeeze = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * docs 是活动文档的路径到全文，给了才核对出处和引文。
 * 从已有的发布生成时不给：存发布的时候核对过了，发布里也不带活动文档。
 * known 是口径里能指定的活动。只编译一部分活动的，要另外给全，不然指定了别的活动会当成没有。
 */
export function compileRules(rules: RuleSet, semantics: Semantics, docs?: Record<string, string>, known: Campaign[] = semantics.campaigns): Compiled {
  const { classes, properties } = semantics.vocabulary;
  const bound = boundNames(semantics.bindings);
  const problems = new Map<string, Problem>();
  // 有问题时占个位置，好接着查后面的。最后只要有一处问题就不会交出结果
  const broken: Node = { kind: 'all', items: [] };

  function add(problem: Problem): void {
    problems.set(JSON.stringify(problem), problem); // 一条策略会按每个适用的活动各编译一遍，同样的问题只报一次
  }
  function report(file: RuleFile<unknown>, path: Path, message: string): void {
    add({ file: file.file, ...file.locate(path), message });
  }

  // ---------- 条件 ----------

  function findProperty(name: string, path: Path, scope: Scope): PropertyTerm | null {
    const property = properties.get(name);
    if (!property) report(scope.file, path, `本体里没有属性 ${name}`);
    else if (property.domain === null || !scope.object.ancestors.includes(property.domain)) {
      const owner = classes.get(property.domain ?? '')?.label ?? '别的对象';
      report(scope.file, path, `${name}（${property.label}）是${owner}的属性，这里的对象是${scope.object.label}`);
    } else if (!hasData(property, bound)) {
      report(scope.file, path, `${name}（${property.label}）没有绑定到数据，不能写进条件`);
    } else return property;
    return null;
  }

  function allowedValues(property: PropertyTerm): Allowed {
    const found = semantics.constraints.find((k) => k.class === property.domain && k.property === property.name);
    const far = property.derived && FARTHEST[property.derived.by];
    return { oneOf: found?.oneOf ?? null, min: found?.min ?? (far && -far), max: found?.max ?? far };
  }

  /** op 配不配这个类型，常量的类型和取值对不对。 */
  function compared(c: Comparison, range: string, allowed: Allowed | null, path: Path, scope: Scope): Compared {
    const fail = (key: string, message: string): Compared => {
      report(scope.file, [...path, key], message);
      return { op: '=', value: '', missing: 'fail' };
    };
    let value = c.value;
    if (c.value_from !== undefined) {
      if (!scope.campaign) return fail('value_from', ONLY_IN_POLICY);
      if (c.value_from === 'campaign') return fail('value_from', ONLY_WITH_CAMPAIGN);
      const name = c.value_from.slice('campaign.'.length);
      if (properties.get(name)?.domain !== 'Campaign') return fail('value_from', `本体里活动没有 ${name} 这个属性`);
      const fact = (scope.campaign as Record<string, unknown>)[name] as Scalar | null | undefined;
      if (fact === null || fact === undefined) return fail('value_from', `活动 ${scope.campaign.name} 没有写 ${name}，这条策略对它生效，要用到`);
      value = fact;
    }
    const type = TYPES[range]!;
    const values = Array.isArray(value) ? value : [value!];
    if (Array.isArray(value) !== (c.op === 'between' || c.op === 'in')) return fail('op', 'between 和 in 要配一个列表，其余的配单个值');
    if (!type.ordered && !['=', '!=', 'in'].includes(c.op)) return fail('op', `取值是${type.name}，只能用 =、!=、in`);
    const wrong = values.find((v) => !type.accepts(v));
    if (wrong !== undefined) return fail('value', `${JSON.stringify(wrong)} 不对，要写${type.name}`);
    const { oneOf, min, max } = allowed ?? { oneOf: null, min: null, max: null };
    const unknown = values.find((v) => oneOf && !oneOf.includes(v as string));
    if (unknown !== undefined) return fail('value', `没有 ${unknown} 这个取值，可以写 ${oneOf!.join('、')}`);
    const outside = values.find((v) => (min !== null && Number(v) < min) || (max !== null && Number(v) > max));
    if (outside !== undefined) return fail('value', `${outside} 超出了范围${min === null ? '' : `，最小是 ${min}`}${max === null ? '' : `，最大是 ${max}`}`);
    if (values.length === 0) return fail('value', '列表是空的');
    if (c.op === 'between' && (values.length !== 2 || values[0]! > values[1]!)) return fail('value', 'between 要写成 [小, 大] 两个值');
    // 布尔值只有两个，!= 换成 = 的另一个
    if (typeof value === 'boolean' && c.op === '!=') return { op: '=', value: !value, missing: 'fail' };
    return { op: c.op, value: value!, missing: 'fail' };
  }

  function linked(c: Linked, path: Path, scope: Scope): Records | null {
    const link = findProperty(c.link, [...path, 'link'], scope);
    if (!link) return null;
    if (link.kind !== 'object') {
      report(scope.file, [...path, 'link'], `${link.name}（${link.label}）不指向别的对象，不能当 link`);
      return null;
    }
    // 绕一圈没有意义，而且 Ontop 5.5.0 遇到这样的 not_exists 会报内部错误
    if (link.range === 'Customer') {
      report(scope.file, [...path, 'link'], `${link.name}（${link.label}）又回到了客户，客户自己的条件直接写在最外层`);
      return null;
    }
    const record = classes.get(link.range!)!;
    return { link, record, where: group(c.where, [...path, 'where'], { ...scope, object: record, nested: true }) };
  }

  /** 聚合算的是哪些记录、哪个属性，算出来是什么类型、能取哪些值。 */
  function tallied(fn: Aggregate, c: Tally, path: Path, scope: Scope): { records: Records; property: PropertyTerm | null; range: string; allowed: Allowed | null } | null {
    const records = linked(c, path, scope);
    if (!records) return null;
    if (c.path === undefined) return { records, property: null, range: 'xsd:integer', allowed: null };
    const property = findProperty(c.path, [...path, 'path'], { ...scope, object: records.record });
    if (!property) return null;
    const additive = fn === 'sum' || fn === 'avg';
    if (property.kind !== 'data' || !TYPES[property.range!]!.ordered || (additive && (property.derived || property.range === 'xsd:date'))) {
      report(scope.file, [...path, 'path'], `${property.name}（${property.label}）不能用在 ${fn} 里`);
      return null;
    }
    return { records, property, range: additive ? 'xsd:decimal' : property.range!, allowed: additive ? null : allowedValues(property) };
  }

  function aggregate(fn: Aggregate, c: Tally & Comparison, path: Path, scope: Scope): Node {
    if (scope.nested) report(scope.file, path, `${fn} 只能直接写在客户这一层，不能放进 where`);
    const tally = tallied(fn, c, path, scope);
    if (!tally) return broken;
    const { records, property, range, allowed } = tally;
    return { kind: 'aggregate', fn, property, ...records, ...compared(c, range, allowed, path, scope) };
  }

  function member(name: string, negated: boolean, path: Path, scope: Scope): Node {
    const segment = classes.get(name);
    if (!segment) report(scope.file, path, `本体里没有类 ${name}`);
    else if (segment.definedIn === null) report(scope.file, path, `${name}（${segment.label}）不是具名客群。限定产品要写 {path: ofProduct, is_a: …}`);
    else if (scope.nested) report(scope.file, path, '客群只能用在客户这一层，不能放进 where');
    else return { kind: 'member', negated, segment, definition: define(name, path, scope) };
    return broken;
  }

  /** 指向活动的属性，和正在判断的那个活动比，或者和写明名字的活动比。 */
  function about(c: Comparison, property: PropertyTerm, path: Path, scope: Scope): Node {
    const fail = (key: string, message: string): Node => {
      report(scope.file, [...path, key], message);
      return broken;
    };
    const isThis = c.value_from === 'campaign';
    if (!isThis && c.value_from !== undefined) return fail('value_from', `${property.name}（${property.label}）指向活动。和正在判断的那个活动比，写成 value_from: campaign；和指定的活动比，写成 value: <活动的英文名>`);
    if (isThis && !scope.campaign) return fail('value_from', ONLY_IN_POLICY);
    if (c.op !== '=') return fail('op', '和活动比，只能用 =');
    if (isThis) return { kind: 'about', property, campaign: scope.campaign!.name, label: null };
    const campaign = known.find((k) => k.name === c.value);
    return campaign ? { kind: 'about', property, campaign: campaign.name, label: campaign.label } : fail('value', `本体里没有活动 ${c.value}`);
  }

  function condition(c: Condition, path: Path, scope: Scope): Node {
    if ('all' in c || 'any' in c) return group(c, path, scope);
    if ('exists' in c || 'not_exists' in c) {
      const negated = 'not_exists' in c;
      const records = linked(negated ? c.not_exists : c.exists, [...path, negated ? 'not_exists' : 'exists'], scope);
      return records ? { kind: 'exists', negated, ...records } : broken;
    }
    if ('is_a' in c && !('path' in c)) return member(c.is_a, false, [...path, 'is_a'], scope);
    if ('is_not_a' in c) return member(c.is_not_a, true, [...path, 'is_not_a'], scope);
    if ('path' in c) {
      const property = findProperty(c.path, [...path, 'path'], scope);
      if (!property) return broken;
      if ('is_a' in c) {
        const cls = classes.get(c.is_a);
        if (property.kind === 'object' && bound.has(property.name) && cls?.ancestors.includes(property.range!) && cls.definedIn === null) {
          return { kind: 'class', property, class: cls };
        }
        report(scope.file, [...path, 'is_a'], `${property.name}（${property.label}）指向的对象不会是 ${c.is_a}`);
        return broken;
      }
      if (property.kind === 'data') return { kind: 'compare', property, ...compared(c, property.range!, allowedValues(property), path, scope) };
      if (property.range === 'Campaign') return about(c, property, path, scope);
      if (c.value_from === 'campaign') report(scope.file, [...path, 'value_from'], ONLY_WITH_CAMPAIGN);
      else report(scope.file, [...path, 'path'], `${property.name}（${property.label}）指向别的对象，不能和常量比`);
      return broken;
    }
    const fn = AGGREGATES.find((f) => f in c)!;
    return aggregate(fn, (c as Record<Aggregate, Tally & Comparison>)[fn], [...path, fn], scope);
  }

  function group(g: Group, path: Path, scope: Scope): Node {
    const kind = 'all' in g ? 'all' : 'any';
    const items = 'all' in g ? g.all : g.any;
    return { kind, items: items.map((c, i) => condition(c, [...path, kind, i], scope)) };
  }

  // ---------- 客群：谁先被引用谁先编译，路上又遇到自己就是成环 ----------

  const definitions = new Map<string, Node>();
  const underway: string[] = [];

  function define(name: string, path: Path, scope: Scope): Node {
    if (underway.includes(name)) {
      report(scope.file, path, `客群引用成环：${[...underway.slice(underway.indexOf(name)), name].join(' → ')}`);
      return broken;
    }
    const file = rules.segments.find((s) => s.rule.segment === name);
    if (!file) return broken; // 缺文件由下面的一一对应报
    if (!definitions.has(name)) {
      underway.push(name);
      definitions.set(name, group(file.rule.when, ['when'], { file, object: classes.get(file.rule.subject)!, nested: false, campaign: null }));
      underway.pop();
    }
    return definitions.get(name)!;
  }

  // ---------- 函数：参数取最小和最大各查一遍，中间的就都成立 ----------

  function flawsOf(f: RuleFile<FunctionRule>): Problem[] {
    const { on, params = {}, compute } = f.rule;
    const flawsAt = (end: 'min' | 'max') => {
      const values = Object.entries(params).map(([param, range]) => [param, range[end]] as const);
      const { fn, tally } = fill(compute, Object.fromEntries(values));
      tallied(fn, tally, ['compute', fn], { file: f, object: classes.get(on)!, nested: false, campaign: null });
      for (const { path } of quotes(tally.where, ['compute', fn, 'where'])) report(f, path, UNDOCUMENTED);
      const found = [...problems.values()];
      problems.clear();
      const noted = (p: Problem): Problem => ({ ...p, message: `${p.message}（${values.map(([param, value]) => `${param} 取 ${value}`).join('、')} 时）` });
      return { found, noted };
    };
    const [low, high] = [flawsAt('min'), flawsAt('max')];
    // 两头报得一样的和参数无关。不一样的写明参数取了几，同一处只报一头
    return [
      ...low.found.map((p) => (high.found.some((q) => isDeepStrictEqual(p, q)) ? p : low.noted(p))),
      ...high.found.filter((q) => !low.found.some((p) => p.at === q.at)).map(high.noted),
    ];
  }
  // 函数有错就停在这里，不然每个引用它的地方都要跟着报一遍
  const flaws = rules.functions.flatMap(flawsOf);
  if (flaws.length > 0) throw new RuleProblems(flaws);

  function orderOf(f: RuleFile<CampaignRule>): CompiledCampaign['order'] {
    const { order } = f.rule;
    const definition = order && rules.functions.find((d) => d.rule.function === order.function)?.rule;
    if (!definition) return null;
    const values = (order.with ?? {}) as Record<string, number>;
    const { fn, tally } = fill(definition.compute, values);
    const { records, property, range } = tallied(fn, tally, ['order'], { file: f, object: classes.get(definition.on)!, nested: false, campaign: null })!;
    if (property && (property.derived || !['xsd:integer', 'xsd:decimal'].includes(range))) report(f, ['order'], `${order.function} 算出来的不是数，不能用来排先后`);
    return { label: definition.label.replace(/\{(\w+)\}/g, (_, param: string) => String(values[param])), tally: { fn, property, ...records } };
  }

  // ---------- 本体和口径文件互相指认，一一对应 ----------

  function pair<T>(kind: string, field: string & keyof T, files: RuleFile<T>[], terms: { name: string; definedIn: string }[]): void {
    for (const f of files) {
      const term = terms.find((t) => t.name === f.rule[field]);
      if (!term) report(f, [field], `本体里没有${kind} ${f.rule[field]}`);
      else if (term.definedIn !== f.file) report(f, [field], `本体里 ${term.name} 的 definedIn 指向 ${term.definedIn}，不是这个文件`);
    }
    for (const t of terms) {
      if (files.some((f) => f.file === t.definedIn && f.rule[field] === t.name)) continue;
      add({ file: t.definedIn, line: null, at: '', message: `缺${kind} ${t.name} 的口径，本体里它的 definedIn 指向这里` });
    }
  }
  const segments = [...classes.values()].flatMap((c) => (c.definedIn === null ? [] : [{ ...c, definedIn: c.definedIn }]));
  pair('活动', 'campaign', rules.campaigns, semantics.campaigns);
  pair('客群', 'segment', rules.segments, segments);
  pair('策略', 'policy', rules.policies, semantics.policies);
  for (const f of rules.policies) {
    const { appliesTo } = semantics.policies.find((p) => p.name === f.rule.policy) ?? {};
    if (appliesTo !== undefined && appliesTo !== f.rule.applies_to) report(f, ['applies_to'], `本体里这条策略挂在 ${appliesTo} 上`);
    if (f.rule.waived_by !== undefined && f.rule.layer !== 'contact') report(f, ['waived_by'], '只有能联系那一层（layer: contact）的策略可以放过，适合不适合不能因为约了时间就不看');
  }

  // ---------- 活动口径自己的规矩 ----------

  for (const f of rules.campaigns) {
    const { rule, effective, when } = f.rule;
    if (rules.campaigns.some((other) => other.file < f.file && other.rule.rule === rule)) report(f, ['rule'], `编号 ${rule} 已经用过`);
    const fact = semantics.campaigns.find((c) => c.name === f.rule.campaign);
    if (effective.from > effective.to) report(f, ['effective'], '开始日期晚于结束日期');
    else if (fact && (effective.from < fact.validFrom || effective.to > fact.validTo)) {
      report(f, ['effective'], `超出了活动的有效期 ${fact.validFrom} 至 ${fact.validTo}`);
    }
    const [kind, items] = 'all' in when ? ['all', when.all] as const : ['any', when.any] as const;
    for (const [i, c] of items.entries()) {
      if (c.quote === undefined) report(f, ['when', kind, i], '缺 quote：活动口径的每一条都要有文档里的原句');
    }
  }
  if (docs) {
    for (const f of rules.campaigns) checkSource(f, docs);
    for (const f of [...rules.segments, ...rules.policies]) {
      for (const { path } of quotes('when' in f.rule ? f.rule.when : f.rule.unless, ['when' in f.rule ? 'when' : 'unless'])) {
        report(f, path, UNDOCUMENTED);
      }
    }
  }

  function checkSource(f: RuleFile<CampaignRule>, texts: Record<string, string>): void {
    const { doc, section } = f.rule.source;
    const text = texts[doc];
    if (text === undefined) return report(f, ['source', 'doc'], `没有 ${doc} 这份文档`);
    if (!text.split('\n').some((line) => /^#+ /.test(line) && squeeze(line.replace(/^#+ /, '')) === squeeze(section))) {
      report(f, ['source', 'section'], `${doc} 里没有“${section}”这一节`);
    }
    for (const { path, quote } of quotes(f.rule.when, ['when'])) {
      if (!squeeze(text).includes(squeeze(quote))) report(f, path, `${doc} 里找不到这句原文：${quote}`);
    }
  }

  // ---------- 汇总 ----------

  /** 讲 one 的那一通不讲 other 这一类。活动类含它的下级。 */
  const avoids = (one: Campaign, other: Campaign) => one !== other && one.notAlongside.some((cls) => classes.get(other.class)!.ancestors.includes(cls));

  const compiled: Compiled = {
    functions: rules.functions.map((file) => ({
      rule: file.rule,
      at: (values) => {
        const { fn, tally } = fill(file.rule.compute, values);
        const { records, property } = tallied(fn, tally, ['compute', fn], { file, object: classes.get(file.rule.on)!, nested: false, campaign: null })!;
        return { fn, property, ...records };
      },
    })),
    segments: rules.segments.flatMap((file) => {
      const segment = classes.get(file.rule.segment);
      if (!segment) return [];
      return [{ segment, definition: define(segment.name, ['segment'], { file, object: classes.get(file.rule.subject)!, nested: false, campaign: null }) }];
    }),
    campaigns: semantics.campaigns.flatMap((campaign) => {
      const f = rules.campaigns.find((r) => r.rule.campaign === campaign.name);
      if (!f) return [];
      const object = classes.get(f.rule.subject)!;
      return [{
        campaign, rule: f.rule,
        eligibility: group(f.rule.when, ['when'], { file: f, object, nested: false, campaign: null }),
        policies: campaign.policies.flatMap((policy) => {
          const file = rules.policies.find((p) => p.rule.policy === policy.name);
          if (!file) return [];
          return [{ policy, layer: file.rule.layer, waivedBy: file.rule.waived_by, admission: negate(group(file.rule.unless, ['unless'], { file, object, nested: false, campaign })) }];
        }),
        order: orderOf(f),
        apartFrom: semantics.campaigns.filter((other) => avoids(campaign, other) || avoids(other, campaign)).map((other) => other.name),
      }];
    }),
  };
  if (problems.size > 0) throw new RuleProblems([...problems.values()]);
  return compiled;
}

/** 一组条件里的全部引文，连同位置。 */
export function* quotes(g: Group, path: Path): Generator<{ path: Path; quote: string }> {
  const kind = 'all' in g ? 'all' : 'any';
  for (const [i, c] of ('all' in g ? g.all : g.any).entries()) {
    const at = [...path, kind, i];
    if (c.quote !== undefined) yield { path: [...at, 'quote'], quote: c.quote };
    if ('all' in c || 'any' in c) yield* quotes(c, at);
    for (const [key, body] of Object.entries(c)) {
      if (typeof body === 'object' && !Array.isArray(body)) yield* quotes((body as Linked).where, [...at, key, 'where']);
    }
  }
}
