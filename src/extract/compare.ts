// 候选和手写的本体比：对上几条，定义哪里不同，多抽了什么，漏了什么、为什么漏。约定见实施计划第 16 节的 M7。
// 表结构来的按绑定指向的表和列对，口径来的按写法对，都不看名字：默认的名字本来就和手写的不同。
import { HOW } from '../platform/spread.ts';
import { INFERRED } from '../rules/generate.ts';
import { formatNumber } from '../rules/readback.ts';
import type { RuleSet } from '../rules/load.ts';
import { boundNames, columnOf } from '../semantic/bindings.ts';
import type { Semantics } from '../semantic/semantics.ts';
import type { ClassTerm, PropertyTerm, Vocabulary } from '../semantic/vocabulary.ts';
import type { InOntology, Kind, RuleCandidate, Skipped, TableCandidate } from './candidate.ts';
import { conditionsByKey, keyOf, segmentKeys, shapeOf, slotValues } from './rules.ts';

export type Missed = { kind: Kind; name: string; label: string; reason: string };
export type Score = {
  kind: Kind;
  candidates: number;
  /** 对上的候选，different 是其中定义有出入的。 */
  matched: number;
  different: number;
  /** 本体里没有的候选。 */
  extra: number;
  /** 本体里这一种一共有几条该抽得到。 */
  reference: number;
  missed: Missed[];
};
export type ValueScore = { reference: number; found: number; missed: { property: string; code: string; label: string; reason: string }[]; extra: { at: string; code: string }[] };
export type Uncovered = { name: string; label: string; kind: 'class' | 'property'; reason: string };

type Reference = Omit<Missed, 'reason'> & { reason: () => string };

const TYPE_WORDS: Record<string, string> = {
  'xsd:integer': '整数', 'xsd:decimal': '数字', 'xsd:date': '日期', 'xsd:time': '时间', 'xsd:boolean': '是或否', 'xsd:string': '文本', 'xsd:dateTime': '带时刻的日期',
};
const typeWord = (type: string | null) => TYPE_WORDS[type ?? 'xsd:string'] ?? type!;

function scoresOf(kinds: Kind[], candidates: { id: string; kind: Kind }[], inOntology: Map<string, InOntology>, references: Reference[]): Score[] {
  const found = new Set([...inOntology.values()].flatMap((term) => term?.name ?? []));
  return kinds.map((kind) => {
    const own = candidates.filter((c) => c.kind === kind).map((c) => inOntology.get(c.id)!);
    const matched = own.filter((term) => term !== null);
    const expected = references.filter((r) => r.kind === kind);
    return {
      kind, candidates: own.length, matched: matched.length, different: matched.filter((term) => term.differences.length > 0).length, extra: own.length - matched.length,
      reference: expected.length, missed: expected.filter((r) => !found.has(r.name)).map(({ reason, ...r }) => ({ ...r, reason: reason() })),
    };
  });
}

// ---------- 表结构 ----------

export function compareTables(candidates: TableCandidate[], skipped: Skipped[], { vocabulary, bindings, constraints }: Pick<Semantics, 'vocabulary' | 'bindings' | 'constraints'>) {
  const { classes, properties, enumValues } = vocabulary;
  const own = [...properties.values()];
  const labelOf = (name: string | null) => (name === null ? '没有写' : (classes.get(name) ?? properties.get(name))?.label ?? name);
  const bindingOf = (table: string) => bindings.find((b) => b.table === table);
  /** 这一列绑给了哪个属性，数据属性和关系都算。 */
  const boundAt = (table: string, column: string): PropertyTerm | null => {
    const binding = bindingOf(table);
    const name = binding && [...binding.columns.keys(), ...binding.links.keys()].find((p) => columnOf(binding, p) === column);
    return (name !== undefined && properties.get(name)) || null;
  };
  const tableOfClass = new Map(candidates.flatMap((c) => (c.kind === 'class' ? [[c.name, c.table] as const] : [])));
  /** 候选里的一个类在本体里是哪个。还没有的，用候选的名字。 */
  const classFor = (name: string) => bindingOf(tableOfClass.get(name)!)?.class ?? name;
  const parentOf = (c: ClassTerm) => c.ancestors.find((a) => a !== c.name && classes.get(a)!.ancestors.length === c.ancestors.length - 1) ?? null;

  function matchOf(c: TableCandidate): ClassTerm | PropertyTerm | null {
    const binding = bindingOf(c.table);
    switch (c.kind) {
      case 'class': return (binding && classes.get(binding.class)) ?? null;
      case 'subclass': {
        const cls = classes.get(c.code);
        return cls && binding && cls.name !== binding.class && cls.ancestors.includes(binding.class) ? cls : null;
      }
      case 'property':
      case 'relation': return boundAt(c.table, c.column);
      case 'inverse': {
        const relation = boundAt(c.table, c.column);
        return (relation && own.find((p) => p.inverseOf === relation.name)) ?? null;
      }
      case 'derived': {
        const base = boundAt(c.table, c.column);
        const derived = own.filter((p) => base && p.derived?.from === base.name);
        return derived.find((p) => p.derived!.by === c.by) ?? derived[0] ?? null;
      }
    }
  }

  function differencesOf(c: TableCandidate, term: ClassTerm | PropertyTerm): string[] {
    const differ = (what: string, ours: string, theirs: string) => (ours === theirs ? [] : [`${what}：抽出来是${ours}，本体里是${theirs}`]);
    if ('ancestors' in term) {
      return differ('上级', c.kind === 'subclass' ? labelOf(classFor(c.parent)) : '没有上级', parentOf(term) === null ? '没有上级' : labelOf(parentOf(term)));
    }
    switch (c.kind) {
      case 'property': {
        if (term.kind === 'object') return [`本体里是关系，指向${labelOf(term.range)}`];
        const { required = false, oneOf = null } = constraints.find((k) => k.class === term.domain && k.property === term.name) ?? {};
        const say = (isRequired: boolean) => (isRequired ? '必填' : '可以是空的');
        return [...differ('类型', typeWord(c.type), typeWord(term.range)), ...differ('必填', say(c.required), say(required)), ...valueDifferences(c, oneOf)];
      }
      case 'relation':
      case 'inverse': return term.kind === 'data' ? ['本体里是属性，不是关系'] : differ('指向', labelOf(classFor(c.to)), labelOf(term.range));
      case 'derived': return differ('换算', HOW[c.by], HOW[term.derived!.by]);
      default: return [];
    }
  }
  function valueDifferences({ values }: Extract<TableCandidate, { kind: 'property' }>, oneOf: string[] | null): string[] {
    if (oneOf === null) return values && 'listed' in values ? ['取值：抽出来列了几种，本体里没有限定'] : [];
    if (values === null || 'withheld' in values) return [`取值：本体里限定了 ${oneOf.join('、')}，没有抽到，${values?.withheld ?? '不是文本列'}`];
    const seen = values.listed.map((v) => v.code);
    const [missing, extra] = [oneOf.filter((v) => !seen.includes(v)), seen.filter((v) => !oneOf.includes(v))];
    return [...(missing.length > 0 ? [`取值：没有抽到 ${missing.join('、')}`] : []), ...(extra.length > 0 ? [`取值：多出 ${extra.join('、')}`] : [])];
  }

  const inOntology = new Map(candidates.map((c): [string, InOntology] => {
    const term = matchOf(c);
    return [c.id, term && { name: term.name, label: term.label, differences: differencesOf(c, term) }];
  }));

  // ---------- 该抽到的有哪些，没抽到的为什么 ----------

  const onColumn = (table: string, column: string) => candidates.filter((c) => c.kind !== 'class' && c.table === table && c.column === column);
  /** 这一列根本没有抽出东西来的原因。抽出来了的返回空。 */
  function reasonAt(table: string, column: string): string | null {
    if (onColumn(table, column).length > 0) return null;
    const reason = skipped.find((s) => s.table === table && s.column === column)?.reason;
    if (reason !== undefined) return `${table}.${column} 没有抽：${reason}`;
    return candidates.some((c) => c.table === table) ? `${table} 里没有 ${column} 这一列` : `库里没有 ${table} 这张表`;
  }
  const sharedWith = (table: string, column: string) => `${table}.${column} 已经对上了${onColumn(table, column).map((c) => inOntology.get(c.id)?.label).filter((label) => label !== undefined).join('、')}`;
  const placeOf = (property: string) => bindings.flatMap((b) => { const column = columnOf(b, property); return column === null ? [] : [{ table: b.table, column }]; })[0]!;

  const bound = boundNames(bindings);
  const refer = (kind: Kind, term: ClassTerm | PropertyTerm, reason: () => string): Reference => ({ kind, name: term.name, label: term.label, reason });
  const references: Reference[] = [
    ...bindings.map((b) => refer('class', classes.get(b.class)!, () => (skipped.some((s) => s.table === b.table) ? `${b.table} 是视图，没有抽` : `库里没有 ${b.table} 这张表`))),
    ...bindings.flatMap(({ class: cls, table, classColumn }) => (classColumn === null ? [] : classes.get(cls)!.descendants.filter((name) => name !== cls).map((name) => refer('subclass', classes.get(name)!, () => {
      const isListed = onColumn(table, classColumn).some((c) => c.kind === 'subclass');
      return isListed ? `${table}.${classColumn} 里没有出现过这个取值` : reasonAt(table, classColumn) ?? `${table}.${classColumn} 没有当成分类的列`;
    })))),
    ...bindings.flatMap(({ table, columns }) => [...columns].map(([name, column]) => refer('property', properties.get(name)!, () => reasonAt(table, column) ?? sharedWith(table, column)))),
    ...bindings.flatMap((b) => [...b.links.keys()].map((name) => refer('relation', properties.get(name)!, () => { const column = columnOf(b, name)!; return reasonAt(b.table, column) ?? sharedWith(b.table, column); }))),
    ...own.filter((p) => p.inverseOf !== null && bound.has(p.inverseOf)).map((p) => refer('inverse', p, () => {
      const { table, column } = placeOf(p.inverseOf!);
      return reasonAt(table, column) ?? `${table}.${column} 没有指向客户的外键`;
    })),
    ...own.filter((p) => p.derived !== null && bound.has(p.derived.from)).map((p) => refer('derived', p, () => {
      const { table, column } = placeOf(p.derived!.from);
      return reasonAt(table, column) ?? (onColumn(table, column).some((c) => c.kind === 'derived') ? `同一列只给一种换算，${sharedWith(table, column)}` : `${table}.${column} 不是日期列`);
    })),
  ];

  // ---------- 取值另算 ----------

  const listed = candidates.flatMap((c) => (c.kind === 'property' && c.values && 'listed' in c.values
    ? c.values.listed.map(({ code }) => ({ at: `${c.table}.${c.column}`, property: inOntology.get(c.id)?.name, code })) : []));
  const isIn = (e: { property: string; code: string }) => listed.some((v) => v.property === e.property && v.code === e.code);
  const values: ValueScore = {
    reference: enumValues.length, found: enumValues.filter(isIn).length,
    missed: enumValues.filter((e) => !isIn(e)).map(({ property, code, label }) => {
      const c = candidates.find((k): k is Extract<TableCandidate, { kind: 'property' }> => k.kind === 'property' && inOntology.get(k.id)?.name === property);
      return { property, code, label, reason: !c ? `${labelOf(property)}没有抽到` : c.values && 'withheld' in c.values ? c.values.withheld : '数据里没有出现过' };
    }),
    extra: listed.filter((v) => !enumValues.some((e) => e.property === v.property && e.code === v.code)).map(({ at, code }) => ({ at, code })),
  };
  return { inOntology, scores: scoresOf(['class', 'subclass', 'property', 'relation', 'inverse', 'derived'], candidates, inOntology, references), values };
}

/** 表结构来的一条是什么意思。类用本体里的叫法，还没有的用候选的名字。 */
export function describeTable(c: TableCandidate, candidates: TableCandidate[], inOntology: Map<string, InOntology>): string {
  const say = (name: string) => { const own = candidates.find((k) => k.name === name)!; return inOntology.get(own.id)?.label ?? name; };
  switch (c.kind) {
    case 'class': return `${c.table} 表，一行一条`;
    case 'subclass': return `${say(c.parent)}的下级类，${c.column} 是 ${c.code}`;
    case 'property': return [`${say(c.of)}的`, typeWord(c.type), c.required ? '必填' : '可以是空的', ...(c.values && 'listed' in c.values ? [`取值 ${c.values.listed.map((v) => v.code).join('、')}`] : [])].join('，');
    case 'relation': return `从${say(c.of)}指向${say(c.to)}`;
    case 'inverse': return `从客户指向${say(c.to)}，和${say(c.relation)}相反`;
    case 'derived': return `${say(c.of)}的，整数，${say(c.from)}${HOW[c.by]}。${c.basis}`;
  }
}

// ---------- 口径 ----------

export function compareRules(candidates: RuleCandidate[], rules: RuleSet, { classes }: Vocabulary) {
  const segments = segmentKeys(rules);
  const written = conditionsByKey(rules);
  const chosen = new Map<string, string>(); // 算法到对上的函数

  function matchOf(c: RuleCandidate): InOntology {
    if (c.kind === 'segment') {
      const cls = classes.get(segments.get(keyOf(c.when)) ?? '');
      return cls ? { name: cls.name, label: cls.label, differences: [] } : null;
    }
    const constants = (values: (string | number)[]) => values.filter((v) => typeof v === 'number').length;
    // 几个函数算法一样的，挑固定的数最少的
    const [match] = rules.functions.filter((f) => shapeOf(f.rule.compute) === shapeOf(c.compute))
      .map(({ rule }) => ({ rule, values: slotValues(rule.compute) })).sort((a, b) => constants(a.values) - constants(b.values));
    if (!match) return null;
    chosen.set(shapeOf(c.compute), match.rule.function);
    const params = slotValues(c.compute).map((v) => String(v).slice(1));
    return {
      name: match.rule.function, label: match.rule.label,
      differences: match.values.flatMap((v, i) => (typeof v === 'number' ? [`${params[i]}：抽出来可以换，定义里固定是 ${formatNumber(v)}`] : [])),
    };
  }
  const inOntology = new Map(candidates.map((c) => [c.id, matchOf(c)]));

  /** 函数定义里固定的数，口径里有没有这么填过。 */
  function isWritten(compute: Extract<RuleCandidate, { kind: 'function' }>['compute']): boolean {
    const fixed = slotValues(compute);
    return candidates.some((c) => c.kind === 'function' && shapeOf(c.compute) === shapeOf(compute)
      && c.seen.some((seen) => Object.values(seen).every((value, i) => typeof fixed[i] !== 'number' || fixed[i] === value)));
  }
  const references: Reference[] = [
    ...[...segments].map(([key, name]): Reference => {
      const count = written.get(key)?.places.length ?? 0;
      return { kind: 'segment', name, label: classes.get(name)?.label ?? name, reason: () => (count === 0 ? '没有活动用到' : `只有 ${count} 个活动用到，两个以上才提`) };
    }),
    ...rules.functions.map(({ rule }): Reference => ({
      kind: 'function', name: rule.function, label: rule.label,
      reason: () => (isWritten(rule.compute) ? `算法和 ${chosen.get(shapeOf(rule.compute))} 一样，口径里的用法都算在它那边` : '没有口径用到'),
    })),
  ];
  return { inOntology, scores: scoresOf(['segment', 'function'], candidates, inOntology, references) };
}

// ---------- 整个本体 ----------

/** 每个类和属性由哪一路给出来。都给不出来的说明原因。 */
export function coverageOf({ classes, properties }: Vocabulary, tables: ReturnType<typeof compareTables>, rules: ReturnType<typeof compareRules>) {
  const namesIn = (found: Map<string, InOntology>) => new Set([...found.values()].flatMap((term) => term?.name ?? []));
  const [byTables, byRules] = [namesIn(tables.inOntology), namesIn(rules.inOntology)];
  const missed = new Map([...tables.scores, ...rules.scores].flatMap((s) => s.missed).map((m) => [m.name, m.reason]));

  function reasonFor(term: ClassTerm | PropertyTerm): string {
    const isClass = 'ancestors' in term;
    const belongsTo = (root: string) => (isClass ? term.ancestors.includes(root) : term.domain === root);
    if (missed.has(term.name)) return missed.get(term.name)!;
    if (belongsTo('Policy')) return '策略由人写，在 ontology/campaigns.ttl 里';
    if (belongsTo('Campaign')) return isClass ? '活动怎么分类由人定，写在 ontology/ 里，业务表里没有' : '活动的事实写在 ontology/campaigns.ttl 里，业务表里没有';
    if (INFERRED.some((relation) => relation === term.name)) return '是口径推出来的结论，不是数据';
    return '没有绑定到表，也没有口径写到';
  }
  const terms = [...[...classes.values()].map((term) => ({ term, kind: 'class' as const })), ...[...properties.values()].map((term) => ({ term, kind: 'property' as const }))];
  return {
    terms: terms.length,
    tables: terms.filter(({ term }) => byTables.has(term.name)).length,
    rules: terms.filter(({ term }) => !byTables.has(term.name) && byRules.has(term.name)).length,
    uncovered: terms.filter(({ term }) => !byTables.has(term.name) && !byRules.has(term.name)).map(({ term, kind }): Uncovered => ({ name: term.name, label: term.label, kind, reason: reasonFor(term) })),
  };
}

/** 这两路都给不出来的东西，本体里各有多少。 */
export function beyondReach({ vocabulary: { classes, properties, enumValues }, constraints }: Pick<Semantics, 'vocabulary' | 'constraints'>) {
  const terms = [...classes.values(), ...properties.values(), ...enumValues];
  return {
    labels: terms.length,
    synonyms: terms.reduce((sum, t) => sum + t.synonyms.length, 0),
    comments: terms.filter((t) => t.comment !== null).length,
    units: terms.filter((t) => t.unit !== null).length,
    ranges: constraints.filter((c) => c.min !== null || c.max !== null).length,
  };
}
