// 动作定义的结构，约定见 docs/implementation-plan.md 第 10.3 节。
// 这里只管结构。名字在不在本体里、类型对不对，由 compile.ts 检查。
import * as z from 'zod';

const name = z.string().regex(/^[A-Za-z]\w*$/, '应当是本体里的名字');
const text = z.string().regex(/\S/, '不能是空白');
const scalar = z.union([z.string(), z.number(), z.boolean()]);
/** 属性到值。值可以写死，也可以写 $ 开头的引用。 */
const values = z.record(name, scalar).refine((v) => Object.keys(v).length > 0, '至少写一个属性');

/** except 是去掉哪几个取值，page_only 是哪几个只有页面能填、助手不能。只有取值固定的能写。 */
const param = z.strictObject({ type: name, label: text.optional(), optional: z.boolean().optional(), except: z.array(text).min(1).optional(), page_only: z.array(text).min(1).optional() });
/** 引用一个参数。 */
const given = z.string().regex(/^\$\w+$/, '要写成 $<参数名>');
const requirement = z.union([
  z.strictObject({ path: name, op: z.literal('='), value: scalar, message: text }),
  z.strictObject({ once_per: z.literal('call'), message: text }),
  // 填的产品要能卖给这位客户。when 是哪几个参数填了什么才核对
  z.strictObject({ can_buy: given, when: z.record(z.string(), text), message: text }),
]);
/** 可以不填的参数，填了才写这一条。 */
const when = given.optional();
const effect = z.union([z.strictObject({ update: values, when }), z.strictObject({ create: name, set: values, when })]);

export const actionRule = z.strictObject({
  action: z.string().regex(/^[a-z][a-z0-9_]*$/, '用小写字母、数字和下划线，字母开头'),
  label: text,
  description: text,
  /** 以前的发布写的是坐席，照样认，不然退不回去。 */
  by: z.enum(['客户经理', '坐席']),
  assistant: z.boolean().optional(),
  /** 只在哪一种谈话里用。不写就是都能用。 */
  kind: z.enum(['outreach', 'inquiry']).optional(),
  on: z.literal('Customer'),
  params: z.record(z.string().regex(/^[a-z][a-z0-9_]*$/, '参数名用小写字母、数字和下划线，字母开头'), param).optional(),
  requires: z.array(requirement).min(1).optional(),
  effects: z.array(effect).min(1).refine((all) => all.filter((e) => 'update' in e).length <= 1, 'update 只写一个，几个属性写在一起'),
});
export type ActionRule = z.infer<typeof actionRule>;
