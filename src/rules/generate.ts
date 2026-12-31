// 由编译好的口径和基准日生成 Ontop 的规则文件、独立查询、证据查询和清单。只管内容，写到哪里由调用的人定。
import { NS } from '../config.ts';
import type { Derivation, EnumTerm } from '../semantic/vocabulary.ts';
import { squeeze, type Compiled, type CompiledCampaign } from './compile.ts';
import { fold, type Test } from './fold.ts';
import { eventOf, readback } from './readback.ts';
import { CUSTOMER_IRI, functionOf, MANAGER_IRI, renderer } from './render.ts';
import { hasZero, inline, type Compared, type Exists, type Node, type Tallied } from './tree.ts';

/** 逐条件判定要用的东西：看证据查询的哪一列，门槛是什么，展示值怎么写。 */
export type Leaf = {
  column: string;
  test: Test;
  missing: Compared['missing'];
  /** 平均、最小、最大才有：参与计算的记录数在哪一列，为 0 就是没有值。Ontop 对空集合求平均得 0，不能当真。 */
  countColumn?: string;
  label: string;
  unit: string | null;
  /** 取回的是日期时，展示成周岁、天数还是整月数。 */
  by: Derivation | null;
  /** 存在与否的条件另取一个最近的日期，只用来展示。event 是那天发生的事，例如“到期”。 */
  nearest?: { column: string; by: Derivation; event: string };
};
export type Judgement = Leaf | { all: Judgement[] } | { any: Judgement[] };

export type ManifestCondition = {
  /** 口径编号或策略名，加上是第几条。 */
  id: string;
  /** 活动自己的资格；适合那一层的策略；能联系那一层的策略。以前的发布没有写明是哪一层，都是 policy。 */
  layer: 'eligibility' | 'policy' | 'contact';
  /** 中文回读。 */
  text: string;
  source: string;
  quote: string | null;
  judgement: Judgement;
  /** 什么情况下可以放过，见策略文件的 waived_by。 */
  waivedBy?: 'appointment';
};
export type ManifestCampaign = {
  campaign: string;
  label: string;
  priority: number;
  exclusiveGroup: string | null;
  rule: string;
  version: number;
  effective: { from: string; to: string };
  /** 基准日在不在生效期内。不在的不写进规则文件，批量和在线都不会给出它。 */
  inEffect: boolean;
  conditions: ManifestCondition[];
  // 下面三样 M8 第 3 步才写进清单，那以前生成的目录里没有
  /** 全行一共多少个名额，不限的是空的。 */
  quota?: number | null;
  /** 不能和哪些活动在同一通里讲。 */
  apartFrom?: string[];
  /** 名单照哪个数从大到小排，查询在 <活动>.order.rq。没有写排法的是空的。 */
  order?: { label: string; unit: string | null } | null;
};
export type Generated = {
  campaigns: ManifestCampaign[];
  /** 文件名到内容：rules.toml、<活动>.suitable.rq、<活动>.match.rq、<活动>.evidence.rq、<活动>.list.rq，写了排法的还有 <活动>.order.rq。 */
  files: Record<string, string>;
};

/** 由规则推出的两个关系：适合；能联系，也就是两层都过。 */
export const INFERRED = ['suitableFor', 'contactableFor'] as const;
export type Inferred = (typeof INFERRED)[number];

const isLayered = (campaigns: Pick<ManifestCampaign, 'conditions'>[]) => campaigns.some((c) => c.conditions.some((k) => k.layer === 'contact'));
/** 这个发布里该问哪个关系。没有分层的，全部策略都算在 suitableFor 里，两层是一回事，也没有 contactableFor 的规则。 */
export const relationIn = (campaigns: Pick<ManifestCampaign, 'conditions'>[], relation: Inferred): Inferred => (isLayered(campaigns) ? relation : 'suitableFor');

/** 名称里要是有换行，后半截会变成规则的内容，Ontop 就起不来了。 */
const comment = (text: string) => `# ${squeeze(text)}`;

const PREFIXES = `PREFIX : <${NS}>\nPREFIX xsd: <http://www.w3.org/2001/XMLSchema#>\n`;

export function generate(compiled: Compiled, codes: EnumTerm[], asOf: string): Generated {
  const say = (node: Node) => readback(node, codes);
  const files: Record<string, string> = {};
  const rules = compiled.segments.map((s) =>
    `${comment(s.segment.label)}\n${PREFIXES}INSERT { ?c a :${s.segment.name} . }\n${where(topLevel(s.definition), say, asOf)}`);
  const contactable: string[] = [];

  const campaigns = compiled.campaigns.map((c): ManifestCampaign => {
    const { campaign, rule } = c;
    const conditions = conditionsOf(c);
    const nodes = conditions.map((k) => k.node);
    const suitable = conditions.filter((k) => k.layer !== 'contact').map((k) => k.node);
    const contact = conditions.filter((k) => k.layer === 'contact').map((k) => k.node);
    const inEffect = rule.effective.from <= asOf && asOf <= rule.effective.to;
    if (inEffect) {
      const title = `${rule.rule} 第 ${rule.version} 版 ${campaign.label}`;
      rules.push(`${comment(title)}\n${PREFIXES}INSERT { ?c :suitableFor :${campaign.name} . }\n${where(suitable, say, asOf)}`);
      contactable.push(`${comment(`${title}，能联系`)}\n${PREFIXES}INSERT { ?c :contactableFor :${campaign.name} . }\n${where(contact, say, asOf, `:suitableFor :${campaign.name}`)}`);
    }
    // 两份独立查询各自把条件写全，不引用规则，才能拿来核对规则
    files[`${campaign.name}.suitable.rq`] = `${PREFIXES}SELECT DISTINCT ?c ${where(suitable.map(inline), say, asOf)}\n`;
    files[`${campaign.name}.match.rq`] = `${PREFIXES}SELECT DISTINCT ?c ${where(nodes.map(inline), say, asOf)}\n`;
    files[`${campaign.name}.list.rq`] = `${PREFIXES}SELECT DISTINCT ?c ${where(nodes.map(inline), say, asOf, OWN, IS_OWN)}\n`; // 名单用的，只算一位客户经理名下的
    const { query, judgements } = evidence(nodes.map(inline), asOf);
    files[`${campaign.name}.evidence.rq`] = query;
    if (c.order) files[`${campaign.name}.order.rq`] = orderQuery(c.order.tally, asOf);
    return {
      campaign: campaign.name, label: campaign.label, priority: campaign.priority, exclusiveGroup: campaign.exclusiveGroup,
      rule: rule.rule, version: rule.version, effective: rule.effective, inEffect,
      conditions: conditions.map(({ node, ...k }, i) => ({ ...k, text: say(node), judgement: judgements[i]! })),
      quota: campaign.quota, apartFrom: c.apartFrom,
      order: c.order && { label: c.order.label, unit: (c.order.tally.property ?? c.order.tally.record).unit },
    };
  });
  if (isLayered(campaigns)) rules.push(...contactable);
  // 用单引号的多行字符串，里面的反斜杠和双引号都按原样
  files['rules.toml'] = `# 由程序生成，不手改。基准日 ${asOf}\nrules = [\n${rules.map((r) => `'''\n${r}\n'''`).join(',\n')}\n]\n`;
  return { campaigns, files };
}

export const topLevel = (node: Node): Node[] => (node.kind === 'all' ? node.items : [node]);

/** 一位客户经理名下的客户。 */
const OWN = `:managedBy ${MANAGER_IRI}`;
const IS_OWN = `?c ${OWN} . `;

/** among 是从哪些客户里挑，默认是全部。inside 要写进每个子查询，见 renderer。 */
function where(nodes: Node[], say: (node: Node) => string, asOf: string, among = 'a :Customer', inside = ''): string {
  const { clause } = renderer(asOf, inside);
  return `WHERE {\n  ?c ${among} .\n${nodes.map((n) => `  ${comment(say(n))}\n  ${clause(n, '?c')}\n`).join('')}}`;
}

/** 一个活动的全部条件：自己的口径在前，再是继承到的策略，适合的在前，能联系的在后。 */
function conditionsOf({ rule, eligibility, policies }: CompiledCampaign) {
  const quotes = 'all' in rule.when ? rule.when.all.map((c) => c.quote!) : [rule.when.any.map((c) => c.quote!).join('；')];
  const inherited = policies.flatMap(({ policy, layer, waivedBy, admission }) => topLevel(admission).map((node, i) => ({
    id: `${policy.name}.${i + 1}`, layer: layer === 'contact' ? 'contact' as const : 'policy' as const, node, source: `${policy.definedIn} ${policy.label}`, quote: null,
    ...(waivedBy && { waivedBy }),
  })));
  return [
    ...topLevel(eligibility).map((node, i) => ({
      id: `${rule.rule}.${i + 1}`, layer: 'eligibility' as const, node, source: `${rule.source.doc} ${rule.source.section}`, quote: quotes[i] ?? null,
    })),
    ...inherited.filter((k) => k.layer === 'policy'), ...inherited.filter((k) => k.layer === 'contact'),
  ];
}

/** 一位客户经理名下的客户，各算一个排先后用的数。一条记录都没有的客户不在里面。 */
function orderQuery(tally: Tallied, asOf: string): string {
  const { select, result } = renderer(asOf, IS_OWN).tally(tally, '?c');
  return `${PREFIXES}SELECT ?c (${result} AS ?value) WHERE { { ${select} } }\n`;
}

/** 单客户证据查询的模板，和每个条件看哪一列。条件里的客群都已经内联。 */
export function evidence(nodes: Node[], asOf: string): { query: string; judgements: Judgement[] } {
  const { fact, found } = renderer(asOf);
  const patterns = new Set<string>(); // 几个条件用到同一个属性时只取一次
  const columns = new Set<string>();

  const judge = (node: Node): Judgement => {
    switch (node.kind) {
      case 'all': return { all: node.items.map(judge) };
      case 'any': return { any: node.items.map(judge) };
      case 'compare': {
        const { property, op, value, missing } = node;
        const { column, pattern } = fact(node);
        patterns.add(pattern);
        columns.add(column);
        return { column, test: fold(property.derived, op, value, asOf), missing, label: property.label, unit: property.unit, by: property.derived?.by ?? null };
      }
      case 'exists': {
        const dated = nearestDate(node);
        const { count, measure, pattern } = found(node, dated ?? undefined);
        patterns.add(pattern);
        columns.add(count);
        if (dated) columns.add(measure);
        return {
          column: count, test: node.negated ? { op: '=', value: 0 } : { op: '>=', value: 1 }, missing: 'fail',
          label: node.record.label, unit: node.record.unit, by: null,
          ...(dated ? { nearest: { column: measure, by: dated.property.derived!.by, event: eventOf(dated.property) } } : {}),
        };
      }
      case 'aggregate': {
        const { property, op, value, missing, record } = node;
        const { count, measure, pattern } = found(node, property ? { fn: functionOf(node), property } : undefined);
        patterns.add(pattern);
        columns.add(property ? measure : count);
        if (!hasZero(node)) columns.add(count);
        return {
          column: property ? measure : count, test: fold(property?.derived ?? null, op, value, asOf), missing,
          ...(hasZero(node) ? {} : { countColumn: count }),
          label: property?.label ?? record.label, unit: property ? property.unit : record.unit, by: property?.derived?.by ?? null,
        };
      }
      default: throw new Error(`证据查询里不该有 ${node.kind}`); // 客群已经内联；限定产品类只出现在 where 里
    }
  };
  const judgements = nodes.map(judge);
  return {
    query: `${PREFIXES}SELECT ${[...columns].map((c) => `?${c}`).join(' ')} WHERE {\n  VALUES ?c { ${CUSTOMER_IRI} }\n${[...patterns].map((p) => `  ${p}\n`).join('')}}\n`,
    judgements,
  };
}

/** where 里直接写了时间窗的，取离基准日最近的一条：将来的取最早，过去的取最晚。 */
function nearestDate({ where: node }: Exists): { fn: string; property: Extract<Node, { kind: 'compare' }>['property'] } | null {
  for (const n of topLevel(node)) {
    if (n.kind === 'compare' && n.property.derived) return { fn: n.property.derived.by === 'daysUntil' ? 'MIN' : 'MAX', property: n.property };
  }
  return null;
}
