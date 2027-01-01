// 起草结果的程序检查：能解析、结构对、名字和类型对得上本体、引文在文档里逐字找得到。
// 通过了才有口径文件和活动事实。见实施计划第 11 节第 3 步。
import { basename } from 'node:path';
import * as z from 'zod';
import { compileRules, quotes, squeeze } from '../rules/compile.ts';
import { generate, type ManifestCampaign } from '../rules/generate.ts';
import { parseRules, RuleProblems, showPath, type Problem, type RuleSet } from '../rules/load.ts';
import { campaignRule, findings, type CampaignRule } from '../rules/schema.ts';
import { ruleYaml } from '../rules/write.ts';
import type { Semantics } from '../semantic/semantics.ts';
import { campaignTurtle, type CampaignFacts } from '../semantic/turtle.ts';

const text = z.string().regex(/\S/, '不能是空白');

/** 模型输出的结构。口径编号、版本、生效期、文档路径由程序填，不让模型写。 */
export const draftSchema = z.strictObject({
  campaign: z.strictObject({
    name: z.string().regex(/^[A-Z][A-Za-z0-9]*$/, '要写成大驼峰的英文名'),
    class: text, label: text.regex(/^.*$/, '只能写一行'), validFrom: z.iso.date(), validTo: z.iso.date(),
    minRiskLevel: z.int().nullable(), benefit: text, mandatoryDisclosure: text.nullable(),
    quotes: z.strictObject({ minRiskLevel: text.nullable(), benefit: text, mandatoryDisclosure: text.nullable() }),
  }),
  rule: z.strictObject({ when: campaignRule.shape.when, section: text }).nullable(),
  missing_terms: z.array(z.strictObject({ phrase: text, why: text, proposed_ttl: text })),
  golden_cases: z.array(z.strictObject({ description: text, expect: z.enum(['suitable', 'ineligible', 'blocked']) })),
});
export type Draft = z.infer<typeof draftSchema>;

/** 一份活动文档：在仓库里的路径和全文。 */
export type ActivityDoc = { path: string; text: string };

/** 起草依据的那个发布。词汇、策略、客群和已有的活动都出自它，只有函数不是。 */
export type Base = {
  releaseId: number;
  asOf: string;
  semantics: Semantics;
  /** 数据里有的产品类，见 src/quality/products.ts。 */
  stocked: Set<string>;
  rules: RuleSet;
  campaigns: ManifestCampaign[];
  /** 工作目录里的函数：草稿要放进工作目录，引用得对着那里的写。 */
  functions: RuleSet['functions'];
};

export type CheckedDraft = {
  facts: CampaignFacts;
  rule: CampaignRule;
  manifest: ManifestCampaign;
  /** 文件名到内容：口径文件、活动事实、独立查询、证据查询。 */
  files: Record<string, string>;
};

export type Outcome = {
  /** 结构对得上就有，哪怕后面的检查没有过。 */
  draft: Draft | null;
  /** 每行先是位置，后是原因。空的就是通过了。 */
  problems: string[];
  /** 通过了，而且写得出口径才有。 */
  checked: CheckedDraft | null;
};

/** 口径文件和活动文档同名。 */
export const ruleFileOf = (doc: ActivityDoc) => `rules/campaigns/${basename(doc.path, '.md')}.yaml`;

export function checkDraft(content: string, doc: ActivityDoc, base: Base): Outcome {
  const unreadable = (...problems: string[]): Outcome => ({ draft: null, problems, checked: null });
  if (content.trim() === '') return unreadable('返回的内容是空白');
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch (e) {
    return unreadable(`不是合法的 json：${(e as Error).message}`);
  }
  const parsed = draftSchema.safeParse(json);
  if (!parsed.success) return unreadable(...parsed.error.issues.flatMap((i) => findings(i)).map((f) => `${showPath(f.path)}  ${f.message}`));

  const draft = parsed.data;
  const problems = [...factProblems(draft, doc, base), ...quoteProblems(draft, doc)];
  if (draft.rule === null && draft.missing_terms.length === 0) problems.push('rule  写不出条件时，要在 missing_terms 里说明缺什么词');
  if (draft.rule === null) return { draft, problems, checked: null };
  try {
    const checked = compileDraft(draft, draft.rule, doc, base);
    return { draft, problems, checked: problems.length === 0 ? checked : null };
  } catch (e) {
    if (!(e instanceof RuleProblems)) throw e;
    return { draft, problems: [...problems, ...e.problems.map((p) => `${positionInOutput(p)}  ${p.message}`)], checked: null };
  }
}

/** 编译按口径文件报位置，模型看到的是自己的输出，要换过来。策略是已经发布的，报在策略上的只会是它用到的最低风险等级不对。 */
const positionInOutput = ({ file, at }: Problem) =>
  file.startsWith('rules/policies/') ? 'campaign.minRiskLevel' : (({ 'source.section': 'rule.section', effective: 'campaign.validTo' })[at] ?? `rule.${at}`);

const campaignClasses = ({ semantics }: Base) => semantics.vocabulary.classes.get('Campaign')!.descendants.filter((name) => name !== 'Campaign');
const inheritedPolicies = (cls: string, { semantics }: Base) =>
  semantics.policies.filter((p) => semantics.vocabulary.classes.get(cls)!.ancestors.includes(p.appliesTo));

/** 文档对应的活动已经发布过，就是改版。 */
const existingCampaign = (doc: ActivityDoc, { semantics }: Base) => semantics.campaigns.find((c) => c.definedIn === ruleFileOf(doc));

function factProblems({ campaign: c }: Draft, doc: ActivityDoc, base: Base): string[] {
  const problems: string[] = [];
  const { classes, properties, enumValues } = base.semantics.vocabulary;
  // 改版沿用原来的名字，模型起的名字用不上
  const { campaigns, policies } = base.semantics;
  const taken = classes.has(c.name) || properties.has(c.name) || [...enumValues, ...campaigns, ...policies].some((k) => k.name === c.name);
  if (taken && !existingCampaign(doc, base)) problems.push(`campaign.name  本体里已经有 ${c.name} 这个名字，换一个`);
  if (!campaignClasses(base).includes(c.class)) {
    problems.push(`campaign.class  没有 ${c.class} 这个活动类，可以写 ${campaignClasses(base).join('、')}`);
  } else if (c.minRiskLevel !== null) {
    // 写了却没有策略去用，这条要求就悄悄丢了
    const used = inheritedPolicies(c.class, base).some((p) =>
      JSON.stringify(base.rules.policies.find((f) => f.rule.policy === p.name)!.rule.unless).includes('"campaign.minRiskLevel"'));
    if (!used) problems.push(`campaign.minRiskLevel  ${c.class} 继承到的策略用不到它，写在这里不起作用。要限制客户的风险等级，写成 rule.when 里的一条`);
  }
  return problems;
}

/** 活动事实里的原文和引文。口径里的引文由 compileRules 核对。 */
function quoteProblems({ campaign: c }: Draft, doc: ActivityDoc): string[] {
  const problems: string[] = [];
  const verbatim = {
    label: c.label, benefit: c.benefit, mandatoryDisclosure: c.mandatoryDisclosure,
    'quotes.minRiskLevel': c.quotes.minRiskLevel, 'quotes.benefit': c.quotes.benefit, 'quotes.mandatoryDisclosure': c.quotes.mandatoryDisclosure,
  };
  for (const [at, quote] of Object.entries(verbatim)) {
    if (quote !== null && !isIn(doc, quote)) problems.push(`campaign.${at}  ${doc.path} 里找不到这句原文：${quote}`);
  }
  for (const key of ['minRiskLevel', 'mandatoryDisclosure'] as const) {
    if ((c[key] === null) !== (c.quotes[key] === null)) problems.push(`campaign.quotes.${key}  和 campaign.${key} 要么都写，要么都是 null`);
  }
  return problems;
}

export const isIn = (doc: ActivityDoc, quote: string): boolean => squeeze(doc.text).includes(squeeze(quote));

/** 草稿引用的全部原句。 */
export const quotesOf = ({ rule, campaign: { quotes: q } }: Draft): string[] => [
  ...(rule ? [...quotes(rule.when, [])].map((c) => c.quote) : []),
  ...[q.minRiskLevel, q.benefit, q.mandatoryDisclosure].filter((s) => s !== null),
];

function compileDraft({ campaign: c }: Draft, drafted: NonNullable<Draft['rule']>, doc: ActivityDoc, base: Base): CheckedDraft {
  const { semantics, rules } = base;
  // 活动类写错的已经报过，先按最上层的类往下查，口径里的问题好一次报全
  const cls = campaignClasses(base).includes(c.class) ? c.class : 'Campaign';
  const definedIn = ruleFileOf(doc);
  // 改版时名字、编号、排序沿用原来的，版本加一。卖哪几款、名额、同一通不讲哪类也沿用，模型不抽这几样
  const existing = existingCampaign(doc, base);
  const released = existing && base.campaigns.find((k) => k.campaign === existing.name)!;
  const facts: CampaignFacts = {
    name: existing?.name ?? c.name, label: c.label, class: cls, minRiskLevel: c.minRiskLevel, benefit: c.benefit, mandatoryDisclosure: c.mandatoryDisclosure,
    priority: existing?.priority ?? null, exclusiveGroup: existing?.exclusiveGroup ?? null,
    sells: existing?.sells ?? [], quota: existing?.quota ?? null, notAlongside: existing?.notAlongside ?? [], validFrom: c.validFrom, validTo: c.validTo, definedIn,
  };
  const rule: CampaignRule = {
    rule: released?.rule ?? `R-${Math.max(...base.campaigns.map((k) => Number(k.rule.slice(2)))) + 1}`,
    campaign: facts.name, version: (released?.version ?? 0) + 1, effective: { from: c.validFrom, to: c.validTo }, subject: 'Customer',
    when: drafted.when, source: { doc: doc.path, section: drafted.section },
  };
  // 只编译这一个活动：客群和策略用发布里的，别的活动有没有问题和它无关。编译的是模型的写法，报错才指得到它自己的输出。
  // 条件里可以指定别的活动，所以全部活动另外给，正在起草的放在最前面
  const campaign = { ...facts, priority: facts.priority ?? 0, policies: inheritedPolicies(cls, base) };
  const compiled = compileRules(
    { ...rules, campaigns: parseRules({ [definedIn]: ruleYaml(rule) }).campaigns }, { ...semantics, campaigns: [campaign] }, { [doc.path]: doc.text },
    [campaign, ...semantics.campaigns],
  );
  const { campaigns, files } = generate(compiled, semantics.vocabulary.enumValues, base.asOf);
  return {
    facts, rule, manifest: campaigns[0]!,
    files: {
      [basename(definedIn)]: ruleYaml(rule, base.functions), 'campaign.ttl': campaignTurtle(facts),
      ...Object.fromEntries(Object.entries(files).filter(([name]) => name.endsWith('.rq'))),
    },
  };
}
