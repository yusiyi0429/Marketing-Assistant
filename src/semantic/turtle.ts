// 把活动事实写成 Turtle，排版和 ontology/campaigns.ttl 一样，人确认后直接贴进去。
import type { Campaign } from './campaigns.ts';

/** 还没有定优先级的，是新起草的活动。 */
export type CampaignFacts = Omit<Campaign, 'policies' | 'priority'> & { priority: number | null };

const literal = (text: string) => `"${text.replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\n').replace(/\r/g, '\\r')}"`;

export function campaignTurtle(c: CampaignFacts): string {
  const lines = [
    `rdfs:label ${literal(c.label)}@zh ;`,
    c.minRiskLevel === null ? null : `:minRiskLevel ${c.minRiskLevel} ;`,
    `:benefit ${literal(c.benefit)}@zh ;`,
    c.mandatoryDisclosure === null ? null : `:mandatoryDisclosure ${literal(c.mandatoryDisclosure)}@zh ;`,
    c.priority === null
      ? '# 这里缺 :priority（数字大的排前面），由人定。和别的活动不能同时推荐的，再写 :exclusiveGroup；卖产品的写 :sells，限名额的写 :quota'
      : `:priority ${c.priority} ;${c.exclusiveGroup === null ? '' : ` :exclusiveGroup ${literal(c.exclusiveGroup)} ;`}`,
    c.sells.length === 0 ? null : `:sells ${c.sells.map((name) => `${literal(name)}@zh`).join(' , ')} ;`,
    c.quota === null ? null : `:quota ${c.quota} ;`,
    c.notAlongside.length === 0 ? null : `:notAlongside ${c.notAlongside.map((cls) => `:${cls}`).join(' , ')} ;`,
    `:validFrom "${c.validFrom}"^^xsd:date ; :validTo "${c.validTo}"^^xsd:date ;`,
    `:definedIn ${literal(c.definedIn)} .`,
  ];
  return `:${c.name} a :${c.class} ; ${lines.filter((line) => line !== null).join('\n    ')}\n`;
}
