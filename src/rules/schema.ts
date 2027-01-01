// 口径文件的结构：三种文件，条件的写法，加上函数。约定见 docs/implementation-plan.md 第 7 节。
// 这里只管结构。名字在不在本体里、类型对不对，由 compile.ts 检查。
import * as z from 'zod';

z.config(z.locales.zhCN());

export type Scalar = string | number | boolean;

const OPS = ['=', '!=', '<', '<=', '>', '>=', 'between', 'in'] as const;
export type Op = (typeof OPS)[number];

export const AGGREGATES = ['count', 'sum', 'avg', 'min', 'max'] as const;
export type Aggregate = (typeof AGGREGATES)[number];

/** value 和 value_from 写一个，也只能写一个。value_from 写 campaign 是正在判断的那个活动，写 campaign.<属性> 是它的一项事实。指向活动的属性，value 写活动的英文名。 */
export type Comparison = { op: Op; value?: Scalar | Scalar[]; value_from?: string };
export type Linked = { link: string; where: Group };
type Measured = Linked & Comparison & { path: string };

export type Group = { all: Condition[] } | { any: Condition[] };
export type Condition = { quote?: string } & (
  | (Comparison & { path: string })
  | { path: string; is_a: string }
  | { is_a: string }
  | { is_not_a: string }
  | { exists: Linked }
  | { not_exists: Linked }
  | { count: Linked & Comparison }
  | { sum: Measured }
  | { avg: Measured }
  | { min: Measured }
  | { max: Measured }
  | Group
);

/** 口径里引用函数的写法。读文件时就展开成上面的聚合，所以 Condition 里没有这一种，起草时模型也不能写。 */
export type Call = { quote?: string } & Comparison & { function: string; with?: Record<string, Scalar> };

const name = z.string().regex(/^[A-Za-z]\w*$/, '应当是本体里的名字');
const text = z.string().regex(/\S/, '不能是空白');
const quote = text.optional();
const scalar = z.union([z.string(), z.number(), z.boolean()]);
const comparison = {
  op: z.enum(OPS),
  value: z.union([scalar, z.array(scalar)]).optional(),
  value_from: z.string().regex(/^campaign(\.[A-Za-z]\w*)?$/, '要写成 campaign 或者 campaign.<属性>').optional(),
};
const hasOneValue = (c: Comparison) => (c.value === undefined) !== (c.value_from === undefined);
const ONE_VALUE = 'value 和 value_from 要写一个，也只能写一个';

const conditions = z.array(z.lazy(() => condition)).min(1);
const group: z.ZodType<Group> = z.union([z.strictObject({ all: conditions }), z.strictObject({ any: conditions })]);
const linked = z.strictObject({ link: name, where: group });
const measured = z.strictObject({ link: name, path: name, where: group, ...comparison }).refine(hasOneValue, ONE_VALUE);

export const condition: z.ZodType<Condition> = z.union([
  z.strictObject({ path: name, ...comparison, quote }).refine(hasOneValue, ONE_VALUE),
  z.strictObject({ path: name, is_a: name, quote }),
  z.strictObject({ is_a: name, quote }),
  z.strictObject({ is_not_a: name, quote }),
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
const functionName = z.string().regex(/^[a-z][a-z0-9_]*$/, '用小写字母、数字和下划线，字母开头');
/** 引用一个函数，不和什么比。 */
const reference = z.strictObject({ function: functionName, with: z.record(z.string(), scalar).optional() });
export type Reference = z.infer<typeof reference>;

/** order 是名单照哪个函数从大到小排，不影响圈到谁。可以不写。 */
export const campaignRule = z.strictObject({
  rule: z.string().regex(/^R-\d+$/, '要写成 R-<数字>'),
  campaign: name,
  version,
  effective: z.strictObject({ from: z.iso.date(), to: z.iso.date() }),
  subject,
  when: group,
  order: reference.optional(),
  source: z.strictObject({ doc: z.string().min(1), section: z.string().min(1) }),
});
export const segmentRule = z.strictObject({ segment: name, version, subject, when: group });
/**
 * layer 是策略管哪一种情况：适合，客户来问和主动联系都看；能联系，主动联系时才看。以前的发布没有写，两种情况都拦。
 * waived_by 是什么情况下可以放过它。只有一种：客户自己约了时间，日子到了。
 */
export const policyRule = z.strictObject({
  policy: name, applies_to: name, layer: z.enum(['suitability', 'contact']).optional(), waived_by: z.literal('appointment').optional(), version, subject, unless: group,
});

export const call: z.ZodType<Call> = z.strictObject({ function: functionName, with: z.record(z.string(), scalar).optional(), ...comparison, quote })
  .refine(hasOneValue, ONE_VALUE);

/** compute 就是去掉比较的聚合，where 里的取值可以写 $参数。 */
const tallied = z.strictObject({ link: name, path: name, where: group });
export const functionRule = z.strictObject({
  function: functionName,
  label: text,
  description: text,
  on: subject,
  params: z.record(functionName, z.strictObject({ type: z.literal('integer'), label: text, min: z.int(), max: z.int() })).optional(),
  compute: z.union([
    z.strictObject({ count: linked }), z.strictObject({ sum: tallied }), z.strictObject({ avg: tallied }),
    z.strictObject({ min: tallied }), z.strictObject({ max: tallied }),
  ]),
});

export type CampaignRule = z.infer<typeof campaignRule>;
export type SegmentRule = z.infer<typeof segmentRule>;
export type PolicyRule = z.infer<typeof policyRule>;
export type FunctionRule = z.infer<typeof functionRule>;

export type Path = (string | number)[];
export type Finding = { path: Path; message: string };

/** 条件有十三种写法，联合类型会把每种都报一遍。只留最像的那种：不认识的字段最少，其次问题最少。 */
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
