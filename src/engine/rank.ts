// 排序。规则只回答“适不适合、能不能联系”，先推哪个由这里定，步骤固定，见实施计划第 9.4 节和第 16 节 M8。
import type { Held } from '../api.ts';
import type { ManifestCampaign } from '../rules/generate.ts';

type Ranked = Pick<ManifestCampaign, 'campaign' | 'label' | 'priority' | 'exclusiveGroup' | 'apartFrom'>;

/** 能联系但这次不推的活动，客户来问时是适合但没有给的。by 是挡住它的那个活动的英文名。 */
export type Suppressed = { campaign: string; label: string } & Held;

/** 主动联系时，除了客户的数据还看这些。 */
export type OutreachContext = {
  /** 先讲哪个活动：从它的名单来的，或者约好谈它。 */
  campaign: string | null;
  /** 名额用完了的活动。 */
  quota_full: string[];
  /** 电话次数满了，是客户自己约的：只谈 campaign，它是空的就一个都不推。 */
  appointment_only: boolean;
  /** 这次谈话里已经答复过的活动。它们不再推荐，但是讲过了，不能和它们同一通讲的照样不推。 */
  answered: string[];
};
/** 客户来问时看这些。适合的都给，互斥组和个数管的是主动推销，不看。 */
export type InquiryContext = {
  kind: 'inquiry';
  /** 客户谢绝营销，一个活动都不提。 */
  opted_out: boolean;
  quota_full: string[];
  /** 写着同一通不讲哪类活动的。这次在谈产品，它们不给。 */
  off_topic: string[];
};
/** 和推荐一起存下来：重放只抄得到一位客户的数据，当时的名额、约定和谈话要照这里的。M8 第 3 步存下来的没有写 kind，都是主动联系的。 */
export type RankContext = OutreachContext | InquiryContext;
export const isInquiry = (context: RankContext | null): context is InquiryContext => context !== null && 'kind' in context;

/** 优先级相同时按活动名排，保证结果确定。 */
const byPriority = (a: Ranked, b: Ranked) => b.priority - a.priority || (a.campaign < b.campaign ? -1 : 1);

/** 客户来问时给哪些。谢绝营销的不写原因：活动一个都不提。 */
function offer<T extends Ranked>(suitable: T[], { opted_out: optedOut, quota_full: full, off_topic: off }: InquiryContext): { chosen: T[]; suppressed: Suppressed[] } {
  const sorted = optedOut ? [] : suitable.toSorted(byPriority);
  const reasonFor = ({ campaign }: T) => (full.includes(campaign) ? 'quota' : off.includes(campaign) ? 'not_alongside' : null);
  return {
    chosen: sorted.filter((c) => reasonFor(c) === null),
    suppressed: sorted.flatMap((c) => { const reason = reasonFor(c); return reason === null ? [] : [{ campaign: c.campaign, label: c.label, reason, by: null }]; }),
  };
}

/** context 是空的，是 M8 第 3 步以前的推荐：不看名额，不看同一通不讲哪类。客户来问时传进来的是适合的，不是能联系的。 */
export function rank<T extends Ranked>(candidates: T[], topN: number, context: RankContext | null): { chosen: T[]; suppressed: Suppressed[] } {
  if (isInquiry(context)) return offer(candidates, context);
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
  for (const c of candidates.toSorted((a, b) => Number(b.campaign === first) - Number(a.campaign === first) || byPriority(a, b))) {
    const held = reasonFor(c);
    if (held) suppressed.push({ campaign: c.campaign, label: c.label, ...held });
    else chosen.push(c);
  }
  return { chosen, suppressed };
}
