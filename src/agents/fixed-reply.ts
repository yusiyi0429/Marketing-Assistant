// 固定话术：全部由程序从工具结果里拼，模型没有写成时用，见实施计划第 12.3 节。
import type { Condition, Explained, FitProduct, FixedReason, FoundProducts, Held, Proposal, RecommendedItem, ToolUse, UnfitProduct } from '../api.ts';
import { yuan } from '../inquiry/fit.ts';
import { bookedAs, dueFact, undisclosed, type Caller, type Names } from './exit-check.ts';

const shown = ({ text, shown }: Condition) => `${text}（${shown ?? '没有数据'}）`;
/** 能联系却没有推，说给客户经理听。命令行里也用它。 */
export function heldBy({ reason, by }: Held): string {
  switch (reason) {
    case 'quota': return '活动的名额已经用完了';
    case 'appointment_only': return by === null ? '这次只谈客户约好的事' : `这次只谈客户约好的${by}`;
    case 'exclusive_group': return `和${by}一次只推一个`;
    case 'not_alongside': return by === null ? '这次在谈产品，不讲它' : `不能和${by}在同一通里讲`;
    case 'top_n': return '这次推荐的名额满了';
  }
}
/** 适不适合，能不能联系，分开说。 */
const verdict = ({ label, suitable, contactable }: Pick<Explained, 'label' | 'suitable' | 'contactable'>) =>
  `${label}${contactable ? '适合这位客户' : suitable ? '适合这位客户，但现在不能主动联系' : '不适合这位客户'}`;
const introduce = ({ label, benefit }: Pick<RecommendedItem, 'label' | 'benefit'>) => `可以介绍${label}：${benefit}。`;
const mustTell = (disclosure: string) => `须原文告知：${disclosure}`;

/** 一款能卖的产品：期限、起购金额、等级、哪天到期。没有的不写。 */
const contentOf = ({ name, class: kind, risk_level: level, term_days: term, min_amount: minimum, ends_on: ends }: FitProduct) =>
  `${name}（${[kind, term === null ? '没有固定期限' : `${term} 天`, ...(minimum === null ? [] : [`${yuan(minimum)}起购`]), ...(level === null ? [] : [`${level} 级`]), ...(ends === null ? [] : [`${ends} 到期`])].join('，')}）`;
const reasonsOf = ({ reasons }: Pick<UnfitProduct, 'reasons'>) => reasons.map((r) => r.text).join('，');
/** 理财和基金的必须披露语，一类只写一遍。 */
const disclosuresOf = (products: Pick<FitProduct, 'disclosure'>[]) => [...new Set(products.flatMap((p) => p.disclosure ?? []))].map(mustTell);
const NEED: Record<FoundProducts['relax'][number]['need'], string> = { amount: '钱再多一些', needed_in: '晚一些再用钱', fluctuation: '能接受再大一些的波动' };

/** 一次工具调用查到了什么。 */
function told(use: ToolUse): string[] {
  switch (use.name) {
    case 'find_products': {
      const { products, unfit, relax } = use.result;
      return [
        products.length === 0 ? '没有合适的产品。' : `能卖给这位客户的：${products.map(contentOf).join('、')}。`,
        ...products.flatMap((p) => p.campaigns.map((c) => `${p.name}正在做${c.label}：${c.benefit}。`)),
        ...disclosuresOf(products),
        // 原因相同的写在一起
        ...Map.groupBy(unfit, reasonsOf).entries().map(([reasons, all]) => `没有列进来的：${all.map((p) => p.name).join('、')}，${reasons}。`),
        ...relax.map(({ need, adds }) => `${NEED[need]}，就有${adds.join('、')}。`),
      ];
    }
    case 'compare_products': {
      const { products } = use.result;
      return [
        ...products.map((p) => `${'ends_on' in p ? contentOf(p) : p.name}${'reasons' in p ? `：${reasonsOf(p)}` : ''}。`),
        ...disclosuresOf(products.filter((p) => 'disclosure' in p)),
      ];
    }
    case 'recommend': return [
      ...use.result.items.map(introduce),
      ...use.result.suppressed.map((s) => `${s.label}也适合，但${heldBy(s)}。`),
    ];
    case 'explain': return [`${verdict(use.result)}：${use.result.conditions.map(shown).join('；')}。`];
    case 'why_not': {
      const { label, failed, suppressed } = use.result;
      if (failed.length > 0) return [`${verdict(use.result)}，没有满足：${failed.map(shown).join('；')}。`];
      return [suppressed ? `${label}适合这位客户，但${heldBy(suppressed)}。` : `${label}适合这位客户，已经在推荐里。`];
    }
    case 'campaign_detail': {
      const { label, benefit, valid_from: from, valid_to: to } = use.result;
      return [`${label}：${benefit}。活动时间 ${from} 至 ${to}。`];
    }
  }
}

/** 主动联系的头一句，能直接念。约的时候写的事由是客户经理自己的话，这里不说。 */
const greeting = ({ manager, booked }: Caller) => `您好，我是您的客户经理${manager}${booked === null ? '' : `，${bookedAs(booked)}`}。您现在方便说话吗？`;

/** 一个活动都没有推，不一定是不适合，也可能是现在不能主动联系。照约好的日子打的，先问候，谈客户约好的事。 */
function nothingToOffer(caller: Caller | null): string {
  if (caller === null) return '这位客户现在没有能主动推荐的活动，先办客户来电要办的事就好。';
  return caller.booked !== null ? greeting(caller) : '这位客户现在没有能推荐的活动，这通电话先不用打。';
}

/** uses 是这一轮查到的，proposals 是提议的。opening 是开场话术，只讲排第一的活动；caller 是主动联系时才有的，那时整段都能直接念。 */
export function fixedReply(reason: FixedReason, uses: ToolUse[], names: Names, opening: boolean, proposals: Proposal[] = [], caller: Caller | null = null): string {
  if (reason === 'nothing_suitable') return nothingToOffer(caller);
  const items = uses.find((u) => u.name === 'recommend')?.result.items ?? [];
  const [first] = items;
  if (opening && first) {
    const due = dueFact(items);
    if (caller !== null) {
      return [greeting(caller), ...(due === null ? [] : [`您有 ${due}。`]), `给您介绍一下${first.label}：${first.benefit}。`, ...(first.disclosure === null ? [] : [first.disclosure]), '您愿意了解一下吗？'].join('\n');
    }
    return [...(due === null ? [] : [`客户关心的事：${due}。`]), introduce(first), ...(first.disclosure === null ? [] : [mustTell(first.disclosure)])].join('\n');
  }
  const lines = [...new Set([...proposals.map((p) => `${p.label}等你确认：${p.fields.map((f) => f.value).join('，')}。`), ...uses.flatMap(told)])];
  if (lines.length === 0) return '助手这次没有答上来。请换个问法再试，或者直接看推荐卡片。';
  return [...lines, ...undisclosed(lines.join('\n'), names).map((c) => mustTell(c.disclosure))].join('\n');
}
