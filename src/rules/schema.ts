// 口径文件的结构：三种文件，以及条件的写法。约定见 docs/implementation-plan.md 第 7 节。
// 这里只管结构。名字在不在本体里、类型对不对，由 compile.ts 检查。
import * as z from 'zod';

z.config(z.locales.zhCN());

export type Scalar = string | number | boolean;

const OPS = ['=', '!=', '<', '<=', '>', '>=', 'between', 'in'] as const;
export type Op = (typeof OPS)[number];

export const AGGREGATES = ['count', 'sum', 'avg', 'min', 'max'] as const;
export type Aggregate = (typeof AGGREGATES)[number];

/** value 和 value_from 写一个，也只能写一个。 */
export type Comparison = { op: Op; value?: Scalar | Scalar[]; value_from?: string };
export type Linked = { link: string; where: Group };
type Measured = Linked & Comparison & { path: string };

export type Group = { all: Condition[] } | { any: Condition[] };
export type Condition = { quote?: string } & (
  | (Comparison & { path: string })
  | { path: string; is_a: string }
  | { is_a: string }
  | { exists: Linked }
  | { not_exists: Linked }
  | { count: Linked & Comparison }
  | { sum: Measured }
  | { avg: Measured }
  | { min: Measured }
  | { max: Measured }
  | Group
);

const name = z.string().regex(/^[A-Za-z]\w*$/, '应当是本体里的名字');
const quote = z.string().regex(/\S/, '不能是空白').optional();
const scalar = z.union([z.string(), z.number(), z.boolean()]);
const comparison = {
  op: z.enum(OPS),
  value: z.union([scalar, z.array(scalar)]).optional(),
  value_from: z.string().regex(/^campaign\.[A-Za-z]\w*$/, '要写成 campaign.<属性>').optional(),
};
const hasOneValue = (c: Comparison) => (c.value === undefined) !== (c.value_from === undefined);
const ONE_VALUE = 'value 和 value_from 要写一个，也只能写一个';

const conditions = z.array(z.lazy(() => condition)).min(1);
const group: z.ZodType<Group> = z.union([z.strictObject({ all: conditions }), z.strictObject({ any: conditions })]);
const linked = z.strictObject({ link: name, where: group });
const measured = z.strictObject({ link: name, path: name, where: group, ...comparison }).refine(hasOneValue, ONE_VALUE);

const condition: z.ZodType<Condition> = z.union([
  z.strictObject({ path: name, ...comparison, quote }).refine(hasOneValue, ONE_VALUE),
  z.strictObject({ path: name, is_a: name, quote }),
  z.strictObject({ is_a: name, quote }),
  z.strictObject({ exists: linked, quote }),
  z.strictObject({ not_exists: linked, quote }),
  z.strictObject({ count: z.strictObject({ link: name, where: group, ...comparison }).refine(hasOneValue, ONE_VALUE), quote }),
  z.strictObject({ sum: measured, quote }),
  z.strictObject({ avg: measured, quote }),
  z.strictObject({ min: measured, quote }),
  z.strictObject({ max: measured, quote }),
  z.strictObject({ all: conditions, quote }),
  z.strictObject({ any: conditions, quote }),
]);

const version = z.int().positive();
const subject = z.literal('Customer');

export const campaignRule = z.strictObject({
  rule: z.string().regex(/^R-\d+$/, '要写成 R-<数字>'),
  campaign: name,
  version,
  effective: z.strictObject({ from: z.iso.date(), to: z.iso.date() }),
  subject,
  when: group,
  source: z.strictObject({ doc: z.string().min(1), section: z.string().min(1) }),
});
export const segmentRule = z.strictObject({ segment: name, version, subject, when: group });
export const policyRule = z.strictObject({ policy: name, applies_to: name, version, subject, unless: group });

export type CampaignRule = z.infer<typeof campaignRule>;
export type SegmentRule = z.infer<typeof segmentRule>;
export type PolicyRule = z.infer<typeof policyRule>;

export type Path = (string | number)[];
type Finding = { path: Path; message: string };

/** 条件有十二种写法，联合类型会把每种都报一遍。只留最像的那种：不认识的字段最少，其次问题最少。 */
function closest(branches: z.core.$ZodIssue[][], base: Path): Finding[] {
  const strangers = (issues: z.core.$ZodIssue[]) =>
    issues.flatMap((i) => (i.code === 'unrecognized_keys' && i.path.length === 0 ? i.keys : [])).length;
  const ranked = branches.map((issues) => ({ strangers: strangers(issues), findings: issues.flatMap((i) => findings(i, base)) }));
  return ranked.reduce((best, b) =>
    b.strangers < best.strangers || (b.strangers === best.strangers && b.findings.length < best.findings.length) ? b : best).findings;
}

/** 把 Zod 的一条报错摊平成位置和原因。 */
export function findings(issue: z.core.$ZodIssue, base: Path = []): Finding[] {
  const path = [...base, ...(issue.path as Path)];
  return issue.code === 'invalid_union' ? closest(issue.errors, path) : [{ path, message: issue.message }];
}
