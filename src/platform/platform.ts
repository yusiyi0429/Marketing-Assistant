// 本体平台的页面要的全部数据，接在一个库和一套进程上。只读，见实施计划第 12.5 节。
import type { Pool } from 'pg';
import type { Ontology, OntologyClass, Operator, Spread, Trial } from '../api.ts';
import { onRelease, type OnRelease } from '../engine/evaluate.ts';
import { devStack } from '../engine/processes.ts';
import { releasedFiles } from '../engine/release.ts';
import { Rejected } from '../rejected.ts';
import type { FunctionRule } from '../rules/schema.ts';
import type { Tallied } from '../rules/tree.ts';
import type { PropertyTerm } from '../semantic/vocabulary.ts';
import { select, shorten } from '../sparql.ts';
import { definitionsOf, type Definitions } from './definitions.ts';
import { derivedSpread, functionSpread, type Use } from './spread.ts';
import { tryDerived, tryFunction, trySegment } from './trial.ts';

type Params = Record<string, unknown>;
type Context = OnRelease & { known: Definitions };

/** 每个类有几条。产品类数持有的笔数，活动类数活动的个数，别的数实例。 */
async function countsOf({ run, semantics }: OnRelease): Promise<Map<string, number>> {
  const { vocabulary: { classes }, bindings, campaigns, policies } = semantics;
  const inData = [...classes.values()].filter((c) => bindings.some((b) => b.class === c.name) || c.definedIn !== null);
  const [products, ...counts] = await Promise.all([
    select(run.endpoint, `SELECT ?k (COUNT(?h) AS ?n) WHERE { ?h :ofProduct ?p . ?p a ?k } GROUP BY ?k`),
    ...inData.map((c) => select(run.endpoint, `SELECT (COUNT(?x) AS ?n) WHERE { ?x a :${c.name} }`)),
  ]);
  return new Map<string, number>([
    ...[...classes.values()].map((c) => [c.name, campaigns.filter((k) => classes.get(k.class)!.ancestors.includes(c.name)).length] as const),
    ['Policy', policies.length],
    ...products!.map((r) => [shorten(r.k!), Number(r.n)] as const),
    ...inData.map((c, i) => [c.name, Number(counts[i]![0]!.n)] as const), // 产品这一类自己有表，数的是产品，盖掉上一行里的
  ]);
}

/** 函数的参数都要填，填在定义写的范围里。 */
function valuesOf({ function: name, params = {} }: FunctionRule, given: Params): Record<string, number> {
  const extra = Object.keys(given).filter((key) => !Object.hasOwn(params, key));
  if (extra.length > 0) throw new Rejected(400, `${name} 没有 ${extra.join('、')} 这个参数`);
  return Object.fromEntries(Object.entries(params).map(([param, { label, min, max }]) => {
    const raw = given[param]; // 地址里写的是文字，请求体里写的是数
    const value = typeof raw === 'string' && /^\d{1,9}$/.test(raw) ? Number(raw) : raw;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw new Rejected(400, `${label}要填 ${min} 到 ${max} 之间的整数`);
    return [param, value];
  }));
}

export function platform(pool: Pool, stack = devStack) {
  const within = onRelease(pool, stack);
  let known: { releaseId: number; definitions: Definitions } | null = null;

  /** 定义在一个发布里不会变，换了发布才重新整理。 */
  const onDefinitions = <T>(work: (context: Context) => Promise<T>) => within(async (context) => {
    const { client, run, semantics } = context;
    if (known?.releaseId !== run.releaseId) known = { releaseId: run.releaseId, definitions: definitionsOf(await releasedFiles(client), semantics, run.campaigns) };
    return work({ ...context, known: known.definitions });
  });
  function functionIn({ known: { compiled } }: Context, name: string, params: Params): { rule: FunctionRule; node: Tallied } {
    const found = compiled.functions.find((f) => f.rule.function === name);
    if (!found) throw new Rejected(404, `没有 ${name} 这个函数`);
    return { rule: found.rule, node: found.at(valuesOf(found.rule, params)) };
  }
  function derivedIn({ semantics }: Context, name: string): PropertyTerm {
    const property = semantics.vocabulary.properties.get(name);
    if (!property?.derived) throw new Rejected(404, `没有 ${name} 这种换算`);
    return property;
  }

  return {
    /** 管本体的人，抽取页和发布页签入时选。客户经理是另一份名单，见 src/session.ts。 */
    operators: async (): Promise<Operator[]> => (await pool.query<Operator>('SELECT operator_id AS id, name FROM app.operator ORDER BY operator_id')).rows,

    ontology: (): Promise<Ontology> => onDefinitions(async (context) => {
      const counts = await countsOf(context);
      const { view } = context.known;
      return {
        release: context.run.releaseId, as_of: context.run.asOf, ...view,
        classes: view.classes.map((c): OntologyClass => ({ ...c, count: counts.get(c.name) ?? 0 })),
      };
    }),

    functionSpread: (name: string, params: Params): Promise<Spread> => onDefinitions(async (context) => {
      const { rule, node } = functionIn(context, name, params);
      const { vocabulary: { classes }, policies, campaigns } = context.semantics;
      const values = valuesOf(rule, params);
      // 只有参数一样的门槛才画得到这张图上
      const uses = context.known.sites.filter((s) => s.function === name && Object.entries(values).every(([k, v]) => s.params[k] === v)).map((s): Use => {
        if (s.kind === 'policy') return { who: classes.get(policies.find((p) => p.name === s.name)!.appliesTo)!.label, say: (names) => `${names}不推`, blocks: true, node: s.node };
        const who = s.kind === 'segment' ? classes.get(s.name)!.label : campaigns.find((c) => c.name === s.name)!.label;
        return { who, say: (names) => names, blocks: false, node: s.node };
      });
      return functionSpread(context.run, node, context.semantics.vocabulary.enumValues, uses);
    }),
    derivedSpread: (name: string): Promise<Spread> => onDefinitions((context) => {
      const property = derivedIn(context, name);
      return derivedSpread(context.run, property, context.semantics.vocabulary.properties.get(property.derived!.from)!);
    }),

    /** 拿一位客户试算。kind 是哪一组：函数、换算、客群。 */
    trial: (kind: 'functions' | 'derived' | 'segments', name: string, customerId: string, params: Params): Promise<Trial> => onDefinitions(async (context) => {
      const { client, run, semantics: { vocabulary }, known: { compiled } } = context;
      if (!/^\d{1,18}$/.test(customerId)) throw new Rejected(400, '客户号是 1 到 18 位数字');
      const { rows: [customer] } = await client.query<{ id: string }>('SELECT customer_id AS id FROM customer WHERE customer_id = $1', [customerId]);
      if (!customer) throw new Rejected(404, '没有这位客户，核对一下客户号');
      const subject = { run, customerId: customer.id, vocabulary }; // 前面多写了 0 的，库里认得出是谁，拼进 IRI 就不是同一位了
      if (kind === 'functions') return tryFunction(subject, functionIn(context, name, params).node);
      if (kind === 'derived') return tryDerived(subject, derivedIn(context, name));
      const found = compiled.segments.find((s) => s.segment.name === name);
      if (!found) throw new Rejected(404, `没有 ${name} 这个客群`);
      return trySegment(subject, found.segment, found.definition, vocabulary.enumValues);
    }),
  };
}
export type Platform = ReturnType<typeof platform>;
