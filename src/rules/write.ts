// 把口径写成 YAML，排版和手写的口径文件一样，评审时才能拿两个文件直接比对。
import { Document, isScalar, isSeq, stringify, visit, type Pair, type Scalar } from 'yaml';
import { collapse, withoutQuotes } from './functions.ts';
import type { RuleFile } from './load.ts';
import type { CampaignRule, FunctionRule } from './schema.ts';

const QUOTED = ['quote', 'section'];

/** 聚合和 functions 里哪个算的一样，就写成对它的引用。 */
export function ruleYaml(rule: CampaignRule, functions: RuleFile<FunctionRule>[] = []): string {
  const doc = new Document({ ...rule, when: collapse(rule.when, functions) });
  visit(doc, {
    // 只有常量的一层写成一行，例如 {path: age, op: ">=", value: 55}。函数引用的参数也写在这一行里
    Map(_key, node) {
      const isFlat = ({ key, value }: Pair) => isScalar(value) || (key as Scalar).value === 'with' || (isSeq(value) && value.items.every(isScalar));
      node.flow = node.items.every(isFlat);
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

/** 条件写成一行，引文不写。 */
export const oneLine = (condition: object): string =>
  stringify(withoutQuotes(condition), { collectionStyle: 'flow', lineWidth: 0, flowCollectionPadding: false }).trim();
