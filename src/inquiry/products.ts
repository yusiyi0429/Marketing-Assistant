// 从库里取产品、客户的等级和测评，和这次谈话里填的需要。能不能卖由 fit.ts 判断。约定见实施计划第 16 节 M8“第 4 步的细节”。
import type { Client } from 'pg';
import * as z from 'zod';
import { FLUCTUATIONS, type Fluctuation, type Needs, type ProductCampaign } from '../api.ts';
import { SPAN } from '../dates.ts';
import { campaignsFor, ranking, type OnRelease } from '../engine/evaluate.ts';
import { isInquiry, type RankContext } from '../engine/rank.ts';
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

/** 再写上每款正在做的活动，和这一通因为在讲哪个活动不能讲它。 */
export async function shelf({ client, run, semantics }: OnRelease, customerId: string, context: RankContext | null): Promise<Product[]> {
  const factsOf = (name: string) => semantics.campaigns.find((c) => c.name === name)!;
  // 主动联系时先讲的活动，和已经答复过的。约好的没有写活动的，看推荐里排第一的
  const told = isInquiry(context) || context === null ? [] : [context.campaign ?? (await ranking(run, customerId, 1, context)).chosen[0]?.campaign ?? null, ...context.answered].filter((c) => c !== null);
  const { rows: [customer] } = await client.query<{ optedOut: boolean }>('SELECT marketing_opt_out AS "optedOut" FROM customer WHERE customer_id = $1', [customerId]);
  const suitable = customer?.optedOut ? [] : await campaignsFor(run, customerId, 'suitableFor');
  const offered = semantics.campaigns.filter(({ name }) => suitable.includes(name) && !context?.quota_full.includes(name)).toSorted((a, b) => b.priority - a.priority);
  /** 讲这个活动时不能讲的几类产品。 */
  const avoidedBy = (name: string) => factsOf(name).notAlongside.flatMap((c) => semantics.vocabulary.classes.get(c)!.dealsIn);

  return (await listed(client, semantics)).map(({ kinds, ...product }) => {
    const by = told.find((name) => avoidedBy(name).some((c) => kinds.includes(c)));
    const campaigns = offered.filter((c) => c.sells.includes(product.name)).map((c): ProductCampaign =>
      ({ campaign: c.name, label: c.label, benefit: c.benefit, disclosure: c.mandatoryDisclosure, valid_to: c.validTo }));
    return { ...product, campaigns, not_alongside: by === undefined ? null : factsOf(by).label };
  });
}
