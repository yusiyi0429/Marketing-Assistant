// 把口径写成 YAML，排版和手写的口径文件一样，评审时才能拿两个文件直接比对。
import { Document, isScalar, isSeq, visit, type Pair, type Scalar } from 'yaml';
import type { CampaignRule } from './schema.ts';

const QUOTED = ['quote', 'section'];

export function ruleYaml(rule: CampaignRule): string {
  const doc = new Document(rule);
  visit(doc, {
    // 只有常量的一层写成一行，例如 {path: age, op: ">=", value: 55}
    Map(_key, node) {
      node.flow = node.items.every(({ value }) => isScalar(value) || (isSeq(value) && value.items.every(isScalar)));
    },
    Seq(_key, node) {
      node.flow = node.items.every(isScalar);
    },
    Pair(_key, pair) {
      const { key, value } = pair as Pair<Scalar<string>, Scalar<string>>;
      if (QUOTED.includes(key.value) || (key.value === 'op' && /\W/.test(value!.value))) value!.type = 'QUOTE_DOUBLE';
    },
  });
  return doc.toString({ lineWidth: 0, flowCollectionPadding: false });
}
