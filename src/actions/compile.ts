// 动作定义对照本体检查，顺带把属性换成表和列。有一处不对就把全部问题一起抛出（RuleProblems），和口径一样。
import { QUERY_TOOLS } from '../api.ts';
import { TYPES } from '../rules/compile.ts';
import { parseFile, RuleProblems, showPath, type Problem, type RuleFile } from '../rules/load.ts';
import type { Path, Scalar } from '../rules/schema.ts';
import { columnOf, type TableBinding } from '../semantic/bindings.ts';
import type { Semantics } from '../semantic/semantics.ts';
import type { PropertyTerm } from '../semantic/vocabulary.ts';
import { actionRule, type ActionRule } from './schema.ts';

/** 要写进一列的值：写死的，或者提交的时候才知道的。part 是参数填的那个活动，现行口径的编号或版本。 */
export type Value = { literal: Scalar } | { from: 'customer' | 'call' | 'today' } | { param: string; part?: 'rule' | 'version' };

export type Choice = { code: string; label: string; comment: string | null };
export type Param = { name: string; label: string; comment: string | null; optional: boolean } & ({ type: 'text' | 'campaign' } | { type: 'choice'; choices: Choice[] });

/** 一类对象存在哪张表，主键是哪一列。 */
export type Target = { class: string; table: string; key: string };
export type Effect = Target & { kind: 'update' | 'create'; set: { property: string; column: string; value: Value }[] };
export type Requirement = { message: string } & ({ column: string; value: Scalar } | { oncePerCall: true });

/** 检查过的动作。存成 actions.json，提交时照着做，不再查本体。 */
export type Action = Pick<ActionRule, 'action' | 'label' | 'description'> & {
  /** 助手能不能提议。 */
  assistant: boolean;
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
};
const PARTS: Record<string, Reference['range']> = { rule: 'xsd:string', version: 'xsd:integer' };

/** files 是路径到全文，只看 actions/ 下的。以前的发布里没有动作，结果是空的。 */
export function compileActions(files: Record<string, string>, semantics: Semantics): Action[] {
  const { classes, properties, enumValues } = semantics.vocabulary;
  const problems: Problem[] = [];
  const labelOf = (cls: string) => classes.get(cls)?.label ?? cls;
  const said = (p: PropertyTerm) => `${p.name}（${p.label}）`;

  function compile(f: RuleFile<ActionRule>): Action | null {
    const { action, label, description, assistant = false, on } = f.rule;
    const report = (path: Path, message: string): null => {
      problems.push({ file: f.file, line: f.lineOf(path), at: showPath(path), message });
      return null;
    };
    if (Object.hasOwn(QUERY_TOOLS, action)) report(['action'], `${action} 是查询工具的名字，换一个`);
    if (f.file !== `actions/${action}.yaml`) report(['action'], `文件名要和动作名相同，应当是 actions/${action}.yaml`);

    const params = Object.entries(f.rule.params ?? {}).flatMap(([name, { type, label: own, optional = false }]): (Param & { property?: string })[] => {
      const path = ['params', name];
      if (Object.hasOwn(RESERVED, name)) report(path, `${name} 是保留的名字，换一个`);
      if (type === 'Campaign') return [{ name, type: 'campaign', label: own ?? labelOf(type), comment: null, optional }];
      if (type === 'string') {
        if (own === undefined) report(path, '文字参数在本体里没有名字，要写 label');
        return [{ name, type: 'text', label: own ?? name, comment: null, optional }];
      }
      const property = properties.get(type);
      if (property?.kind !== 'data' || property.range !== 'xsd:string') {
        report([...path, 'type'], `不认识 ${type}。可以写 string、Campaign，或者取值是文字的属性名`);
        return [];
      }
      const choices = enumValues.filter((e) => e.property === type).map(({ code, label, comment }) => ({ code, label, comment }));
      const common = { name, property: type, label: own ?? property.label, comment: property.comment, optional };
      return [choices.length > 0 ? { ...common, type: 'choice', choices } : { ...common, type: 'text' }];
    });

    function reference(raw: string, path: Path): Reference | null {
      const [, name = '', part] = /^\$(\w+)(?:\.(\w+))?$/.exec(raw) ?? [];
      const param = params.find((p) => p.name === name);
      if (part === undefined && Object.hasOwn(RESERVED, name)) return RESERVED[name]!;
      if (part === undefined && param) {
        const { type, property, optional } = param;
        return { value: { param: name }, range: type === 'campaign' ? 'Campaign' : 'xsd:string', property, optional };
      }
      if (param?.type === 'campaign' && Object.hasOwn(PARTS, part ?? '')) {
        return { value: { param: name, part: part as 'rule' | 'version' }, range: PARTS[part!]!, optional: param.optional };
      }
      return report(path, `不认识 ${raw}。可以写 $customer、$call、$today、$<参数名>，活动参数还可以写 $<参数名>.rule 和 $<参数名>.version`);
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
      const type = TYPES[property.range!];
      const { oneOf = null, min = null, max = null } = constraintOn(property) ?? {};
      if (!type) report(path, `${said(property)}指向${labelOf(property.range!)}，不能写死，要写 $ 开头的引用`);
      else if (!type.accepts(value)) report(path, `${JSON.stringify(value)} 不对，要写${type.name}`);
      else if (oneOf && !oneOf.includes(value as string)) report(path, `没有 ${value} 这个取值，可以写 ${oneOf.join('、')}`);
      else if ((min !== null && Number(value) < min) || (max !== null && Number(value) > max)) report(path, `${value} 超出了范围`);
      else return true;
      return false;
    }

    function assign(name: string, raw: Scalar, binding: TableBinding, path: Path): Effect['set'] {
      const found = locate(name, binding, path);
      if (!found) return [];
      const { property, column } = found;
      if (typeof raw !== 'string' || !raw.startsWith('$')) return isAllowed(raw, property, path) ? [{ property: name, column, value: { literal: raw } }] : [];
      const from = reference(raw, path);
      if (!from) return [];
      const isEnum = enumValues.some((e) => e.property === name);
      if (from.range !== property.range || (isEnum && from.property !== name)) report(path, `${raw} 和 ${said(property)}不是同一种值`);
      if (from.optional && isRequired(property)) report(path, `${said(property)}是必填的，参数 ${raw} 却可以不填`);
      return [{ property: name, column, value: from.value }];
    }

    /** 指向别的对象的也算必填：记录不知道是谁的，就没有用。 */
    const isRequired = (p: PropertyTerm) => p.kind === 'object' || (constraintOn(p)?.required ?? false);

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
      const found = locate(r.path, subject, [...path, 'path']);
      return found && isAllowed(r.value, found.property, [...path, 'value']) ? [{ column: found.column, value: r.value, message: r.message }] : [];
    });

    const effects = f.rule.effects.flatMap((e, i): Effect[] => {
      if ('update' in e) {
        return [{ kind: 'update', ...targetOf(subject), set: Object.entries(e.update).flatMap(([name, raw]) => assign(name, raw, subject, ['effects', i, 'update', name])) }];
      }
      const path = ['effects', i];
      const binding = bindingOf(e.create, [...path, 'create']);
      if (!binding) return [];
      const own = [...properties.values()].filter((p) => p.domain === e.create && columnOf(binding, p.name) !== null);
      if (!own.some((p) => p.range === on)) report([...path, 'create'], `${e.create}（${labelOf(e.create)}）里没有写是哪位${labelOf(on)}的`);
      for (const p of own) if (isRequired(p) && !Object.hasOwn(e.set, p.name)) report([...path, 'set'], `缺 ${said(p)}，它是必填的`);
      return [{ kind: 'create', ...targetOf(binding), set: Object.entries(e.set).flatMap(([name, raw]) => assign(name, raw, binding, [...path, 'set', name])) }];
    });

    return { action, label, description, assistant, on: targetOf(subject), params: params.map(({ property: _, ...p }) => p), requires, effects };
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
