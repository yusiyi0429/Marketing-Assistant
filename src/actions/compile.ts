// 动作定义对照本体检查，顺带把属性换成表和列。有一处不对就把全部问题一起抛出（RuleProblems），和口径一样。
import { QUERY_TOOLS } from '../api.ts';
import { TYPES } from '../rules/compile.ts';
import { parseFile, RuleProblems, type Problem, type RuleFile } from '../rules/load.ts';
import type { Path, Scalar } from '../rules/schema.ts';
import { columnOf, type TableBinding } from '../semantic/bindings.ts';
import type { Semantics } from '../semantic/semantics.ts';
import type { PropertyTerm } from '../semantic/vocabulary.ts';
import type { Session } from '../session.ts';
import { actionRule, type ActionRule } from './schema.ts';

/** 要写进一列的值：写死的，或者提交的时候才知道的。needs 是这次谈话里填的三样需要；part 是参数填的那个活动现行口径的编号或版本，或者填的那款产品的编号。 */
export type Value = { literal: Scalar }
  | { from: 'customer' | 'call' | 'today' | 'kind' | 'needs.amount' | 'needs.needed_in' | 'needs.fluctuation' }
  | { param: string; part?: 'rule' | 'version' | 'id' };

/** 两种谈话各叫什么。 */
export const KINDS: Record<Session['kind'], string> = { outreach: '主动联系', inquiry: '客户来问' };

export type Choice = { code: string; label: string; comment: string | null };
/** retired 是 except 去掉的取值：不能再填，以前提交过的要说得出名字。pageOnly 是助手不能填的几个。 */
export type Param = { name: string; label: string; comment: string | null; optional: boolean }
  & ({ type: 'text' | 'campaign' | 'product' | 'date' | 'time' | 'boolean' } | { type: 'choice'; choices: Choice[]; retired?: Choice[]; pageOnly?: string[] });

/** 一类对象存在哪张表，主键是哪一列。 */
export type Target = { class: string; table: string; key: string };
/** when 是填了哪个参数才写，不写就是总要写。 */
export type Effect = Target & { kind: 'update' | 'create'; when?: string; set: { property: string; column: string; value: Value }[] };
/** canBuy 是哪个产品参数要核对能不能卖给这位客户，when 里的参数都填的是那个值才核对。 */
export type Requirement = { message: string } & ({ column: string; value: Scalar } | { oncePerCall: true } | { canBuy: string; when: Record<string, string> });

/** 检查过的动作。存成 actions.json，提交时照着做，不再查本体。 */
export type Action = Pick<ActionRule, 'action' | 'label' | 'description'> & {
  /** 助手能不能提议。 */
  assistant: boolean;
  /** 只在哪一种谈话里用。不写就是两种都能用。 */
  kind?: Session['kind'];
  on: Target;
  params: Param[];
  requires: Requirement[];
  effects: Effect[];
};

/** 引用的值是什么类型。property 是取值照哪个属性，填错了属性要认得出来。 */
type Reference = { value: Value; range: string; property?: string; optional?: boolean };

const RESERVED: Record<string, Reference> = {
  customer: { value: { from: 'customer' }, range: 'Customer' },
  call: { value: { from: 'call' }, range: 'xsd:string' },
  today: { value: { from: 'today' }, range: 'xsd:date' },
  kind: { value: { from: 'kind' }, range: 'xsd:string', property: 'appointmentKind' },
  'needs.amount': { value: { from: 'needs.amount' }, range: 'xsd:decimal', optional: true },
  'needs.needed_in': { value: { from: 'needs.needed_in' }, range: 'xsd:integer', optional: true },
  'needs.fluctuation': { value: { from: 'needs.fluctuation' }, range: 'xsd:string', property: 'fluctuation', optional: true },
};
const PARTS: Record<string, Reference['range']> = { rule: 'xsd:string', version: 'xsd:integer' };

/** 直接写着类型的参数在本体里没有名字。word 是报错时怎么说。 */
const PLAIN: Record<string, { type: 'text' | 'date' | 'time' | 'boolean'; range: string; word: string }> = {
  string: { type: 'text', range: 'xsd:string', word: '文字' }, date: { type: 'date', range: 'xsd:date', word: '日期' },
  time: { type: 'time', range: 'xsd:time', word: '时间' }, boolean: { type: 'boolean', range: 'xsd:boolean', word: '是否' },
};
const KNOWN_TYPES = Object.values(PLAIN);
const RANGES: Record<Param['type'], string> = {
  campaign: 'Campaign', product: 'Product', choice: 'xsd:string', text: 'xsd:string', date: 'xsd:date', time: 'xsd:time', boolean: 'xsd:boolean',
};
/** 24 小时制。口径里没有按时刻判断的条件，所以不在 TYPES 里。 */
export const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const LITERALS: typeof TYPES = { ...TYPES, 'xsd:time': { name: 'HH:MM 格式的时间', accepts: (v) => TIME.test(String(v)), ordered: true } };

/** files 是路径到全文，只看 actions/ 下的。以前的发布里没有动作，结果是空的。 */
export function compileActions(files: Record<string, string>, semantics: Semantics): Action[] {
  const { classes, properties, enumValues } = semantics.vocabulary;
  const problems: Problem[] = [];
  const labelOf = (cls: string) => classes.get(cls)?.label ?? cls;
  const said = (p: PropertyTerm) => `${p.name}（${p.label}）`;

  function compile(f: RuleFile<ActionRule>): Action | null {
    const { action, label, description, assistant = false, kind, on } = f.rule;
    const report = (path: Path, message: string): null => {
      problems.push({ file: f.file, ...f.locate(path), message });
      return null;
    };
    if (Object.hasOwn(QUERY_TOOLS, action)) report(['action'], `${action} 是查询工具的名字，换一个`);
    if (f.file !== `actions/${action}.yaml`) report(['action'], `文件名要和动作名相同，应当是 actions/${action}.yaml`);

    const params = Object.entries(f.rule.params ?? {}).flatMap(([name, { type, label: own, optional = false, except = [], page_only: pageOnly = [] }]): (Param & { property?: string })[] => {
      const path = ['params', name];
      if (Object.keys(RESERVED).some((r) => r.split('.')[0] === name)) report(path, `${name} 是保留的名字，换一个`);
      const property = properties.get(type);
      const known = enumValues.filter((e) => e.property === type).map(({ code, label, comment }) => ({ code, label, comment }));
      for (const [field, codes] of [['except', except], ['page_only', pageOnly]] as const) {
        if (codes.length > 0 && known.length === 0) report([...path, field], '只有取值固定的参数能去掉几个取值');
        else for (const [i, code] of codes.entries()) if (!known.some((c) => c.code === code)) report([...path, field, i], `没有 ${code} 这个取值，可以写 ${known.map((c) => c.code).join('、')}`);
      }
      if (type === 'Campaign' || type === 'Product') return [{ name, type: type === 'Campaign' ? 'campaign' : 'product', label: own ?? labelOf(type), comment: null, optional }];
      if (Object.hasOwn(PLAIN, type)) {
        if (own === undefined) report(path, `${PLAIN[type]!.word}参数在本体里没有名字，要写 label`);
        return [{ name, type: PLAIN[type]!.type, label: own ?? name, comment: null, optional }];
      }
      const plain = property?.kind === 'data' ? KNOWN_TYPES.find((t) => t.range === property.range) : undefined;
      if (!property || !plain) {
        report([...path, 'type'], `不认识 ${type}。可以写 ${Object.keys(PLAIN).join('、')}、Campaign、Product，或者取值是${KNOWN_TYPES.map((t) => t.word).join('、')}的属性名`);
        return [];
      }
      const common = { name, property: type, label: own ?? property.label, comment: property.comment, optional };
      if (known.length === 0) return [{ ...common, type: plain.type }];
      const [choices, retired] = [known.filter((c) => !except.includes(c.code)), known.filter((c) => except.includes(c.code))];
      if (choices.length === 0) report([...path, 'except'], '取值都去掉了，没有可以填的');
      else if (choices.every((c) => pageOnly.includes(c.code))) report([...path, 'page_only'], '助手没有可以填的了');
      return [{ ...common, type: 'choice', choices, ...(retired.length > 0 && { retired }), ...(pageOnly.length > 0 && { pageOnly }) }];
    });

    function reference(raw: string, path: Path): Reference | null {
      if (Object.hasOwn(RESERVED, raw.slice(1))) return RESERVED[raw.slice(1)]!;
      const [, name = '', part] = /^\$(\w+)(?:\.(\w+))?$/.exec(raw) ?? [];
      const param = params.find((p) => p.name === name);
      if (part === undefined && param) {
        const { type, property, optional } = param;
        return { value: { param: name, ...(type === 'product' && { part: 'id' }) }, range: RANGES[type], property, optional };
      }
      if (param?.type === 'campaign' && Object.hasOwn(PARTS, part ?? '')) {
        return { value: { param: name, part: part as 'rule' | 'version' }, range: PARTS[part!]!, optional: param.optional };
      }
      return report(path, `不认识 ${raw}。可以写 ${Object.keys(RESERVED).map((r) => `$${r}`).join('、')}、$<参数名>，活动参数还可以写 $<参数名>.rule 和 $<参数名>.version`);
    }

    const constraintOn = (p: PropertyTerm) => semantics.constraints.find((c) => c.class === p.domain && c.property === p.name);

    /** 这个类的哪个属性写在哪一列。属性要是它自己的，而且有绑定。 */
    function locate(name: string, binding: TableBinding, path: Path): { property: PropertyTerm; column: string } | null {
      const property = properties.get(name);
      if (!property) return report(path, `本体里没有属性 ${name}`);
      if (property.domain !== binding.class) return report(path, `${said(property)}是${labelOf(property.domain ?? '')}的属性，这里的对象是${labelOf(binding.class)}`);
      const column = columnOf(binding, name);
      return column === null ? report(path, `${said(property)}没有绑定到数据`) : { property, column };
    }

    /** 写死的值，类型和取值对不对。 */
    function isAllowed(value: Scalar, property: PropertyTerm, path: Path): boolean {
      const type = LITERALS[property.range!];
      const { oneOf = null, min = null, max = null } = constraintOn(property) ?? {};
      if (!type) report(path, `${said(property)}指向${labelOf(property.range!)}，不能写死，要写 $ 开头的引用`);
      else if (!type.accepts(value)) report(path, `${JSON.stringify(value)} 不对，要写${type.name}`);
      else if (oneOf && !oneOf.includes(value as string)) report(path, `没有 ${value} 这个取值，可以写 ${oneOf.join('、')}`);
      else if ((min !== null && Number(value) < min) || (max !== null && Number(value) > max)) report(path, `${value} 超出了范围`);
      else return true;
      return false;
    }

    /** given 是这一条写的时候一定填了的参数。 */
    function assign(name: string, raw: Scalar, binding: TableBinding, path: Path, given?: string): Effect['set'] {
      const found = locate(name, binding, path);
      if (!found) return [];
      const { property, column } = found;
      if (typeof raw !== 'string' || !raw.startsWith('$')) return isAllowed(raw, property, path) ? [{ property: name, column, value: { literal: raw } }] : [];
      const from = reference(raw, path);
      if (!from) return [];
      const isEnum = enumValues.some((e) => e.property === name);
      if (from.range !== property.range || (isEnum && from.property !== name)) report(path, `${raw} 和 ${said(property)}不是同一种值`);
      const isGiven = 'param' in from.value && from.value.param === given;
      if (from.optional && !isGiven && isRequired(property)) report(path, `${said(property)}是必填的，参数 ${raw} 却可以不填`);
      return [{ property: name, column, value: from.value }];
    }

    /** 约束里没有写的，指向别的对象的也算必填：记录不知道是谁的，就没有用。 */
    const isRequired = (p: PropertyTerm) => constraintOn(p)?.required ?? p.kind === 'object';

    const bindingOf = (cls: string, path: Path): (TableBinding & { key: string }) | null => {
      const binding = semantics.bindings.find((b) => b.class === cls);
      if (!classes.has(cls)) return report(path, `本体里没有类 ${cls}`);
      if (!binding) return report(path, `${cls}（${labelOf(cls)}）没有绑定到数据`);
      if (binding.key === null) return report(path, `${cls}（${labelOf(cls)}）没有单独的编号，不能用动作新增`);
      return { ...binding, key: binding.key };
    };
    const targetOf = ({ class: cls, table, key }: TableBinding & { key: string }): Target => ({ class: cls, table, key });

    const subject = bindingOf(on, ['on']);
    if (!subject) return null;

    const requires = (f.rule.requires ?? []).flatMap((r, i): Requirement[] => {
      const path = ['requires', i];
      if ('once_per' in r) return [{ oncePerCall: true, message: r.message }];
      if ('can_buy' in r) {
        const canBuy = r.can_buy.slice(1);
        if (params.find((p) => p.name === canBuy)?.type !== 'product') report([...path, 'can_buy'], `${r.can_buy} 不是产品参数`);
        for (const [name, code] of Object.entries(r.when)) {
          const param = params.find((p) => p.name === name);
          if (param?.type !== 'choice') report([...path, 'when', name], `没有取值固定的参数 ${name}`);
          else if (!param.choices.some((c) => c.code === code)) report([...path, 'when', name], `没有 ${code} 这个取值，可以写 ${param.choices.map((c) => c.code).join('、')}`);
        }
        return [{ canBuy, when: r.when, message: r.message }];
      }
      const found = locate(r.path, subject, [...path, 'path']);
      return found && isAllowed(r.value, found.property, [...path, 'value']) ? [{ column: found.column, value: r.value, message: r.message }] : [];
    });

    const effects = f.rule.effects.flatMap((e, i): Effect[] => {
      const path = ['effects', i];
      const when = e.when?.slice(1);
      const awaited = params.find((p) => p.name === when);
      if (when !== undefined && !awaited) report([...path, 'when'], `没有参数 ${when}`);
      if (awaited && !awaited.optional) report([...path, 'when'], `参数 ${e.when} 总是要填的，不用写 when`);
      const conditional = when === undefined ? {} : { when };
      if ('update' in e) {
        return [{ kind: 'update', ...targetOf(subject), ...conditional, set: Object.entries(e.update).flatMap(([name, raw]) => assign(name, raw, subject, [...path, 'update', name], when)) }];
      }
      const binding = bindingOf(e.create, [...path, 'create']);
      if (!binding) return [];
      const own = [...properties.values()].filter((p) => p.domain === e.create && columnOf(binding, p.name) !== null);
      if (!own.some((p) => p.range === on)) report([...path, 'create'], `${e.create}（${labelOf(e.create)}）里没有写是哪位${labelOf(on)}的`);
      for (const p of own) if (isRequired(p) && !Object.hasOwn(e.set, p.name)) report([...path, 'set'], `缺 ${said(p)}，它是必填的`);
      return [{ kind: 'create', ...targetOf(binding), ...conditional, set: Object.entries(e.set).flatMap(([name, raw]) => assign(name, raw, binding, [...path, 'set', name], when)) }];
    });

    return { action, label, description, assistant, ...(kind && { kind }), on: targetOf(subject), params: params.map(({ property: _, ...p }) => p), requires, effects };
  }

  const own = Object.keys(files).filter((file) => file.startsWith('actions/')).sort();
  const actions = own.flatMap((file) => {
    if (!/^actions\/[^/]+\.yaml$/.test(file)) {
      problems.push({ file, line: null, at: '', message: '动作文件直接放在 actions/ 下，扩展名是 .yaml' });
      return [];
    }
    const parsed = parseFile(file, files[file]!, actionRule, problems);
    return (parsed && compile(parsed)) ?? [];
  });
  if (problems.length > 0) throw new RuleProblems(problems);
  return actions;
}
