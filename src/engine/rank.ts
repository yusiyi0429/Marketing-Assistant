// 排序。规则只回答“适不适合、能不能联系”，先推哪个由这里定，步骤固定，见实施计划第 9.4 节。
import type { ManifestCampaign } from '../rules/generate.ts';

type Ranked = Pick<ManifestCampaign, 'campaign' | 'label' | 'priority' | 'exclusiveGroup'>;

/** 适合但这次不推的活动。by 是同一个互斥组里排在它前面的那个。 */
export type Suppressed = { campaign: string; label: string; reason: 'exclusive_group' | 'top_n'; by: string | null };

export function rank<T extends Ranked>(suitable: T[], topN: number): { chosen: T[]; suppressed: Suppressed[] } {
  // 优先级相同时按活动名排，保证结果确定
  const ordered = suitable.toSorted((a, b) => b.priority - a.priority || (a.campaign < b.campaign ? -1 : 1));
  const chosen: T[] = [];
  const suppressed: Suppressed[] = [];
  for (const c of ordered) {
    const { campaign, label, exclusiveGroup } = c;
    const first = exclusiveGroup === null ? c : ordered.find((o) => o.exclusiveGroup === exclusiveGroup)!;
    if (first !== c) suppressed.push({ campaign, label, reason: 'exclusive_group', by: first.campaign });
    else if (chosen.length >= topN) suppressed.push({ campaign, label, reason: 'top_n', by: null });
    else chosen.push(c);
  }
  return { chosen, suppressed };
}
