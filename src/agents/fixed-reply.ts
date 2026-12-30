// 固定话术：全部由程序从工具结果里拼，模型没有写成时用，见实施计划第 12.3 节。
import type { Condition, FixedReason, Held, Proposal, RecommendedItem, ToolUse } from '../api.ts';
import { dueFact, undisclosed, type Names } from './exit-check.ts';

const shown = ({ text, shown }: Condition) => `${text}（${shown ?? '没有数据'}）`;
const heldBy = ({ reason, by }: Held) => (reason === 'exclusive_group' ? `和${by}一次只推一个` : '这次推荐的名额满了');
const introduce = ({ label, benefit }: Pick<RecommendedItem, 'label' | 'benefit'>) => `可以介绍${label}：${benefit}。`;
const mustTell = (disclosure: string) => `须原文告知：${disclosure}`;

/** 一次工具调用查到了什么。 */
function told(use: ToolUse): string[] {
  switch (use.name) {
    case 'recommend': return [
      ...use.result.items.map(introduce),
      ...use.result.suppressed.map((s) => `${s.label}也适合，但${heldBy(s)}。`),
    ];
    case 'explain': return [`${use.result.label}${use.result.suitable ? '适合这位客户' : '不适合这位客户'}：${use.result.conditions.map(shown).join('；')}。`];
    case 'why_not': {
      const { label, suitable, failed, suppressed } = use.result;
      if (!suitable) return [`${label}不适合这位客户，没有满足：${failed.map(shown).join('；')}。`];
      return [suppressed ? `${label}适合这位客户，但${heldBy(suppressed)}。` : `${label}适合这位客户，已经在推荐里。`];
    }
    case 'campaign_detail': {
      const { label, benefit, valid_from: from, valid_to: to } = use.result;
      return [`${label}：${benefit}。活动时间 ${from} 至 ${to}。`];
    }
  }
}

/** uses 是这一轮查到的，proposals 是提议的。opening 是开场话术，只讲排第一的活动。 */
export function fixedReply(reason: FixedReason, uses: ToolUse[], names: Names, opening: boolean, proposals: Proposal[] = []): string {
  if (reason === 'nothing_suitable') return '这位客户现在没有适合推荐的活动，按来电的事情正常服务就好。';
  const items = uses.find((u) => u.name === 'recommend')?.result.items ?? [];
  const [first] = items;
  if (opening && first) {
    const due = dueFact(items);
    return [...(due === null ? [] : [`客户关心的事：${due}。`]), introduce(first), ...(first.disclosure === null ? [] : [mustTell(first.disclosure)])].join('\n');
  }
  const lines = [...new Set([...proposals.map((p) => `${p.label}等你确认：${p.fields.map((f) => f.value).join('，')}。`), ...uses.flatMap(told)])];
  if (lines.length === 0) return '助手这次没有答上来。请换个问法再试，或者直接看推荐卡片。';
  return [...lines, ...undisclosed(lines.join('\n'), names).map((c) => mustTell(c.disclosure))].join('\n');
}
