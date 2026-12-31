// 这次谈话里每款产品挂着哪些活动、能不能讲。约定见实施计划第 16 节 M8“第 4 步的细节”。
import type { ProductCampaign } from '../api.ts';
import { ranking, TOP_N, type OnRelease } from '../engine/evaluate.ts';
import { isInquiry, type RankContext } from '../engine/rank.ts';
import type { Product } from './fit.ts';
import { listed } from './products.ts';

/** 再写上每款正在做的活动，和这一通因为在讲哪个活动不能讲它。活动就是这时候会推荐的那几个，和 recommend 是同一套判断：没有推的不从产品这里说出去。 */
export async function shelf({ client, run, semantics }: OnRelease, customerId: string, context: RankContext | null): Promise<Product[]> {
  const factsOf = (name: string) => semantics.campaigns.find((c) => c.name === name)!;
  const offered = (await ranking(run, customerId, TOP_N, context)).chosen.map((c) => factsOf(c.campaign));
  // 主动联系时先讲的活动，和已经答复过的。约好的没有写活动的，看推荐里排第一的
  const told = isInquiry(context) || context === null ? [] : [context.campaign ?? offered[0]?.name ?? null, ...context.answered].filter((c) => c !== null);
  /** 讲这个活动时不能讲的几类产品。 */
  const avoidedBy = (name: string) => factsOf(name).notAlongside.flatMap((c) => semantics.vocabulary.classes.get(c)!.dealsIn);

  return (await listed(client, semantics)).map(({ kinds, ...product }) => {
    const by = told.find((name) => avoidedBy(name).some((c) => kinds.includes(c)));
    const campaigns = offered.filter((c) => c.sells.includes(product.name)).map((c): ProductCampaign =>
      ({ campaign: c.name, label: c.label, benefit: c.benefit, disclosure: c.mandatoryDisclosure, valid_to: c.validTo }));
    return { ...product, campaigns, not_alongside: by === undefined ? null : factsOf(by).label };
  });
}
