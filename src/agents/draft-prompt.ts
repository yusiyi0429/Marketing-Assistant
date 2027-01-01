// 起草用的提示词：prompts/draft/ 里的文字，填上词汇表、策略和两个示例。
// 系统提示词在同一个发布下每次都一样，又放在对话最前面，这样前缀缓存才能命中。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../config.ts';
import { TYPES } from '../rules/compile.ts';
import type { RuleSet } from '../rules/load.ts';
import { boundNames, hasData } from '../semantic/bindings.ts';
import type { Semantics } from '../semantic/semantics.ts';
import type { ClassTerm, PropertyTerm, Term, Vocabulary } from '../semantic/vocabulary.ts';
import type { Base } from './draft-check.ts';
import { fill, readPrompt } from './template.ts';

/** 做示例的两个活动，写的是文档的文件名。答案就在提示词里，评测时不计分。 */
export const EXAMPLES = ['pension_week', 'wealth_checkup'];

const read = (name: string) => readPrompt(join('draft', name));

export const retryPrompt = (problems: string[]): string => fill(read('retry.md'), { problems: problems.join('\n') });

export function systemPrompt({ semantics, rules, stocked }: Pick<Base, 'semantics' | 'rules' | 'stocked'>): string {
  return fill(read('system.md'), {
    vocabulary: describeVocabulary(semantics, rules, stocked), policies: describePolicies(semantics, rules),
    examples: EXAMPLES.map((name) =>
      `### ${name}\n\n活动文档：\n\n${quoteBlock(readFileSync(join(ROOT, 'campaign_docs', `${name}.md`), 'utf8'))}\n\n输出：\n\n\`\`\`json\n${read(`${name}.json`)}\`\`\``).join('\n\n'),
  });
}

/** 文档自己也有标题，加上引用符号，免得和外面的标题混在一起。 */
export const quoteBlock = (text: string) => text.trimEnd().split('\n').map((line) => `> ${line}`.trimEnd()).join('\n');

const named = ({ name, label, synonyms }: Term) => `${name} ${label}${synonyms.length === 0 ? '' : `（也叫${synonyms.join('、')}）`}`;
/** 名字，后面跟着说明。没有的说明不写。 */
const item = (term: Term, ...details: (string | null)[]) => {
  const said = [...details, term.comment].filter((d) => d !== null).map((d) => d.replace(/。$/, ''));
  return `- ${named(term)}${said.length === 0 ? '' : `：${said.join('。')}`}`;
};

function describeVocabulary({ vocabulary, constraints, bindings, campaigns }: Semantics, rules: RuleSet, stocked: Set<string>): string {
  const { classes, properties, enumValues } = vocabulary;
  const bound = boundNames(bindings);

  const describe = (p: PropertyTerm): string => {
    if (p.kind === 'object') {
      const target = classes.get(p.range!)!;
      const exactly = p.range === 'Campaign' ? '，或者用 = 指定哪一个' : '';
      return item(p, p.inverseOf === null ? `用 is_a 限定是哪种${target.label}${exactly}` : `关联，指向 ${named(target)}`);
    }
    const codes = constraints.find((k) => k.class === p.domain && k.property === p.name)?.oneOf;
    if (codes) return item(p, `取值是 ${codes.map((code) => { const e = enumValues.find((v) => v.property === p.name && v.code === code)!; return named({ ...e, name: code }); }).join('、')}`);
    return item(p, `${TYPES[p.range!]!.name}${p.unit === null ? '' : `，单位${p.unit}`}`);
  };
  // 指回客户的属性（heldBy）不能写进条件，不列
  const own = (cls: string) => [...properties.values()].filter((p) => p.domain === cls && p.range !== 'Customer' && hasData(p, bound));
  const records = [classes.get('Customer')!, ...own('Customer').filter((p) => p.kind === 'object').map((p) => classes.get(p.range!)!)];

  return [
    ...records.map((c) => `### ${named(c)}的属性\n\n${own(c.name).map(describe).join('\n')}`),
    // 只有名称的产品类不告诉模型：写进口径，一个人也圈不到
    `### 产品类\n\n${tree(vocabulary, 'Product', (name) => stocked.has(name))}`,
    `### 具名客群\n\n${rules.segments.map((f) => item(classes.get(f.rule.segment)!, `定义是 ${JSON.stringify(f.rule.when)}`)).join('\n')}`,
    `### 活动类\n\n${tree(vocabulary, 'Campaign')}`,
    // 只给名字：口径里可以指定别的活动。属于哪一类、口径怎么写不说，不然起草回归就泄了题
    `### 已有的活动\n\n${campaigns.map((c) => `- ${c.name} ${c.label}`).join('\n')}`,
  ].join('\n\n');
}

const describePolicies = ({ vocabulary, policies }: Semantics, rules: RuleSet): string =>
  policies.map((p) => {
    const { unless } = rules.policies.find((f) => f.rule.policy === p.name)!.rule;
    return `- ${p.label}：挂在 ${p.appliesTo}（${vocabulary.classes.get(p.appliesTo)!.label}）上，对它和下级类的活动生效。排除 ${JSON.stringify(unless)}`;
  }).join('\n');

/** 一个类的全部下级，每低一级缩进一层。wanted 是要列哪些。 */
function tree({ classes }: Vocabulary, root: string, wanted = (_name: string) => true): string {
  const depth = (name: string) => classes.get(name)!.ancestors.length;
  const path = (c: ClassTerm) => c.ancestors.toSorted((a, b) => depth(a) - depth(b)).join('/');
  return classes.get(root)!.descendants.filter((name) => name !== root && wanted(name)).map((name) => classes.get(name)!)
    .sort((a, b) => (path(a) < path(b) ? -1 : 1))
    .map((c) => `${'  '.repeat(depth(c.name) - depth(root) - 1)}${item(c)}`).join('\n');
}
