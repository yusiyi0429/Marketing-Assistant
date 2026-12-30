// 活动事实，连同沿活动类层次继承到的策略。
import { FUSEKI_SPARQL } from '../config.ts';
import { select, shorten } from '../sparql.ts';
import { loadResources } from './resources.ts';

export type Policy = { name: string; label: string; appliesTo: string; definedIn: string };

export type Campaign = {
  name: string;
  label: string;
  class: string;
  minRiskLevel: number | null;
  benefit: string;
  mandatoryDisclosure: string | null;
  priority: number;
  exclusiveGroup: string | null;
  /** 卖哪几款产品，写的是产品名称。空的不卖产品。 */
  sells: string[];
  /** 全行一共多少个名额。没有写的不限。 */
  quota: number | null;
  /** 同一通不讲哪几类活动。 */
  notAlongside: string[];
  validFrom: string;
  /** 含当天。 */
  validTo: string;
  /** 口径文件在仓库里的路径。 */
  definedIn: string;
  /** 挂在自己的类和各级上级类上的策略，全部叠加生效。 */
  policies: Policy[];
};

export async function loadPolicies(endpoint = FUSEKI_SPARQL): Promise<Policy[]> {
  return (await loadResources(endpoint, '?s a :Policy .')).map((r) => ({
    name: r.name, label: r.required('rdfs:label'), appliesTo: r.required('appliesTo'), definedIn: r.required('definedIn'),
  }));
}

export async function loadCampaigns(endpoint = FUSEKI_SPARQL): Promise<Campaign[]> {
  const [campaigns, policies, inherited] = await Promise.all([
    loadResources(endpoint, '?s a/rdfs:subClassOf* :Campaign .'),
    loadPolicies(endpoint),
    select(endpoint, `SELECT DISTINCT ?campaign ?policy WHERE {
      ?campaign a/rdfs:subClassOf* ?class . ?class rdfs:subClassOf* :Campaign . ?policy a :Policy ; :appliesTo ?class
    } ORDER BY ?campaign ?policy`),
  ]);
  const policyByName = new Map(policies.map((p) => [p.name, p]));
  return campaigns.map((r) => {
    const number = (property: string) => { const value = r.optional(property); return value === null ? null : Number(value); };
    return {
      name: r.name,
      label: r.required('rdfs:label'),
      class: r.required('rdf:type'),
      minRiskLevel: number('minRiskLevel'),
      benefit: r.required('benefit'),
      mandatoryDisclosure: r.optional('mandatoryDisclosure'),
      priority: Number(r.required('priority')),
      exclusiveGroup: r.optional('exclusiveGroup'),
      sells: r.all('sells'),
      quota: number('quota'),
      notAlongside: r.all('notAlongside'),
      validFrom: r.required('validFrom'),
      validTo: r.required('validTo'),
      definedIn: r.required('definedIn'),
      policies: inherited.filter((i) => shorten(i.campaign!) === r.name).map((i) => policyByName.get(shorten(i.policy!))!),
    };
  });
}
