// 语义层的全部内容，一次取齐。规则的检查和生成都用它。
import { FUSEKI_SPARQL } from '../config.ts';
import { loadBindings, type TableBinding } from './bindings.ts';
import { loadCampaigns, loadPolicies, type Campaign, type Policy } from './campaigns.ts';
import { loadConstraints, type Constraint } from './constraints.ts';
import { loadVocabulary, type Vocabulary } from './vocabulary.ts';

export type Semantics = {
  vocabulary: Vocabulary;
  constraints: Constraint[];
  bindings: TableBinding[];
  campaigns: Campaign[];
  policies: Policy[];
};

export async function loadSemantics(endpoint = FUSEKI_SPARQL): Promise<Semantics> {
  const [vocabulary, constraints, bindings, campaigns, policies] = await Promise.all([
    loadVocabulary(endpoint), loadConstraints(endpoint), loadBindings(endpoint), loadCampaigns(endpoint), loadPolicies(endpoint),
  ]);
  return { vocabulary, constraints, bindings, campaigns, policies };
}
