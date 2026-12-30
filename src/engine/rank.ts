// 排序。规则只回答“适不适合、能不能联系”，先推哪个由这里定，步骤固定，见实施计划第 9.4 节和第 16 节 M8。
import type { Held } from '../api.ts';
import type { ManifestCampaign } from '../rules/generate.ts';

type Ranked = Pick<ManifestCampaign, 'campaign' | 'label' | 'priority' | 'exclusiveGroup' | 'apartFrom'>;

/** 能联系但这次不推的活动。by 是挡住它的那个活动的英文名。 */
export type Suppressed = { campaign: string; label: string } & Held;

/** 除了客户的数据，推荐还看这些。和推荐一起存下来：重放只抄得到一位客户的数据，当时的名额、约定和谈话要照这里的。 */
export type RankContext = {
  /** 先讲哪个活动：从它的名单来的，或者约好谈它。 */
  campaign: string | null;
  /** 名额用完了的活动。 */
  quota_full: string[];
  /** 电话次数满了，是客户自己约的：只谈 campaign，它是空的就一个都不推。 */
  appointment_only: boolean;
  /** 这次谈话里已经答复过的活动。它们不再推荐，但是讲过了，不能和它们同一通讲的照样不推。 */
  answered: string[];
};

/** 优先级相同时按活动名排，保证结果确定。 */
const byPriority = (a: Ranked, b: Ranked) => b.priority - a.priority || (a.campaign < b.campaign ? -1 : 1);

/** context 是空的，是 M8 第 3 步以前的推荐：不看名额，不看同一通不讲哪类。 */
export function rank<T extends Ranked>(contactable: T[], topN: number, context: RankContext | null): { chosen: T[]; suppressed: Suppressed[] } {
  const { campaign: first, quota_full: full, appointment_only: only, answered } = context ?? { campaign: null, quota_full: [], appointment_only: false, answered: [] };
  const chosen: T[] = [];
  const suppressed: Suppressed[] = [];
  /** 每个互斥组里留下的那个。 */
  const heads = new Map<string, string>();
  const reasonFor = ({ campaign, exclusiveGroup, apartFrom = [] }: T): Held | null => {
    if (full.includes(campaign)) return { reason: 'quota', by: null };
    if (only && campaign !== first) return { reason: 'appointment_only', by: first };
    const head = exclusiveGroup === null ? undefined : heads.get(exclusiveGroup);
    if (head !== undefined) return { reason: 'exclusive_group', by: head };
    const told = context === null ? [] : [...(first === null ? [] : [first]), ...answered, ...chosen.map((c) => c.campaign)];
    const apart = told.find((name) => name !== campaign && apartFrom.includes(name));
    if (apart !== undefined) return { reason: 'not_alongside', by: apart };
    if (exclusiveGroup !== null) heads.set(exclusiveGroup, campaign);
    return chosen.length >= topN ? { reason: 'top_n', by: null } : null;
  };
  for (const c of contactable.toSorted((a, b) => Number(b.campaign === first) - Number(a.campaign === first) || byPriority(a, b))) {
    const held = reasonFor(c);
    if (held) suppressed.push({ campaign: c.campaign, label: c.label, ...held });
    else chosen.push(c);
  }
  return { chosen, suppressed };
}
