// 从库里取产品、客户的等级和测评，和这次谈话里填的需要。能不能卖由 fit.ts 判断。约定见实施计划第 16 节 M8“第 4 步的细节”。
import type { Client } from 'pg';
import * as z from 'zod';
import { FLUCTUATIONS, type Fluctuation, type Needs } from '../api.ts';
import { SPAN } from '../dates.ts';
import type { OnRelease } from '../engine/evaluate.ts';
import type { Semantics } from '../semantic/semantics.ts';
import type { Buyer, Product } from './fit.ts';

const Span = z.string().regex(SPAN, '多久要写成 26d、6m、1y');
/** 客户的四样需要。金额的上限照业务表 inquiry 的 NUMERIC(14,2)。 */
export const NEEDS = {
  amount: z.number().positive().lt(1e12),
  available_in: Span,
  needed_in: Span,
  fluctuation: z.enum(Object.keys(FLUCTUATIONS) as [Fluctuation, ...Fluctuation[]]),
};
/** 一样都没有填。 */
export const NOTHING: Needs = { amount: null, available_in: null, needed_in: null, fluctuation: null };

/** 这次谈话里填的需要，页面和助手填的是同一份。 */
export async function needsOf(client: Client, session: string): Promise<Needs> {
  const { rows } = await client.query<{ needs: Needs | null }>('SELECT needs FROM app.session WHERE session_id = $1', [session]);
  return rows[0]?.needs ?? NOTHING;
}
/** 填了的盖掉，没有填的照 known。 */
export async function fillNeeds(client: Client, session: string, known: Needs, filled: { [K in keyof Needs]?: Needs[K] | undefined }): Promise<Needs> {
  const needs = Object.fromEntries(Object.entries(known).map(([key, value]) => [key, filled[key as keyof Needs] ?? value])) as Needs;
  await client.query('UPDATE app.session SET needs = $2 WHERE session_id = $1', [session, JSON.stringify(needs)]);
  return needs;
}

/** 看客户的等级、测评和年龄。 */
export async function buyerOf(client: Client, customerId: string): Promise<Buyer> {
  const { rows } = await client.query<Buyer>('SELECT risk_level AS level, assessment_date AS assessed, birth_date AS born FROM customer WHERE customer_id = $1', [customerId]);
  if (!rows[0]) throw new Error(`没有客户 ${customerId}`);
  return rows[0];
}

/** 上架停售的都在。信用卡不看。kinds 是产品类自己和它的上级。 */
export type Listed = Omit<Product, 'campaigns' | 'not_alongside'> & { kinds: string[] };
export async function listed(client: Client, { vocabulary: { classes } }: Pick<Semantics, 'vocabulary'>): Promise<Listed[]> {
  const { rows } = await client.query<Omit<Listed, 'kinds' | 'disclosure'>>(
    `SELECT product_id AS id, product_name AS name, product_class AS class, risk_level, term_days, min_amount::float8 AS min_amount, on_sale FROM product ORDER BY product_id`);
  return rows.map((row) => {
    const { label, ancestors, disclosure } = classes.get(row.class)!;
    return { ...row, class: label, disclosure, kinds: ancestors };
  }).filter((p) => !p.kinds.includes('CreditCard'));
}

/** 参数里的枚举：活动取自正在运行的发布，产品取自库里，没有信用卡。 */
export type Choices = { campaigns: string[]; products: string[] };
export const choicesOf = async ({ client, run, semantics }: OnRelease): Promise<Choices> =>
  ({ campaigns: run.campaigns.map((c) => c.campaign), products: (await listed(client, semantics)).map((p) => p.name) });
