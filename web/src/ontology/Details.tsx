// 右边的详情：打开的是一个类、属性、关系、策略还是活动，各看各的。都有出处、说明、定义的原文。
import type { ReactNode } from 'react';
import { ArrowRight, ChevronDown, Pencil } from 'lucide-react';
import type { Definition, Ontology, OntologyCampaign, OntologyClass, OntologyPolicy, OntologyProperty, OntologyRelation } from '../../../src/api.ts';
import { Button } from '#ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '#ui/collapsible';
import { Code, count, Counting, FOCUS, Part, Point, Points, RULED, Uses } from './parts.tsx';
import { editAt, itemAt, labelIn, termAt, type Group } from './places.ts';

export type Term =
  | { kind: 'class'; term: OntologyClass } | { kind: 'property'; term: OntologyProperty } | { kind: 'relation'; term: OntologyRelation }
  | { kind: 'policy'; term: OntologyPolicy } | { kind: 'campaign'; term: OntologyCampaign };

/** 名字对应的那一样。换了发布，原来的名字可能就没有了。 */
export function termOf({ classes, properties, relations, policies, campaigns }: Ontology, name: string | null): Term | null {
  const by = <T extends { name: string }>(list: T[]) => list.find((x) => x.name === name);
  const [cls, property, relation, policy, campaign] = [by(classes), by(properties), by(relations), by(policies), by(campaigns)];
  return cls ? { kind: 'class', term: cls } : property ? { kind: 'property', term: property } : relation ? { kind: 'relation', term: relation }
    : policy ? { kind: 'policy', term: policy } : campaign ? { kind: 'campaign', term: campaign } : null;
}

export function Details({ ontology, open }: { ontology: Ontology; open: Term }) {
  switch (open.kind) {
    case 'class': return <ClassDetails ontology={ontology} term={open.term} />;
    case 'property': return <PropertyDetails ontology={ontology} term={open.term} />;
    case 'relation': return <RelationDetails ontology={ontology} term={open.term} />;
    case 'policy': return <PolicyDetails ontology={ontology} term={open.term} />;
    case 'campaign': return <CampaignDetails ontology={ontology} term={open.term} />;
  }
}

/** 字里的链接：平时和正文一样，指着才有下划线。 */
const To = ({ href, children }: { href: string; children: ReactNode }) => <a href={href} className={`rounded-full underline-offset-4 hover:underline ${FOCUS}`}>{children}</a>;
const Named = ({ ontology, name }: { ontology: Ontology; name: string }) => <To href={termAt(name)}>{labelIn(ontology, name)}</To>;
/** 几个名字，顿号隔开，点一个就过去。 */
export const Names = ({ ontology, names }: { ontology: Ontology; names: string[] }) => names.map((name, i) => <span key={name}>{i > 0 && '、'}<Named ontology={ontology} name={name} /></span>);

const Pen = ({ name, label }: { name: string; label: string }) => (
  <Button variant="ghost" size="icon-sm" className="shrink-0 text-muted-foreground" aria-label={`改${label}`} title="修改" nativeButton={false} render={<a href={editAt(name)} />}><Pencil /></Button>
);

/** 最上面一行是出处和条数，下面是名称和说明。 */
export const Head = ({ kind, title, says, pen }: { kind: ReactNode; title: string; says: ReactNode; pen?: ReactNode }) => (
  <>
    <p className={`truncate ${RULED}`}>{kind}</p>
    <div className="mt-2.5 flex items-start justify-between gap-2"><h1 className="font-heading text-[1.75rem] leading-10 text-balance">{title}</h1>{pen && <span className="mt-1">{pen}</span>}</div>
    {says && <p className="mt-1.5 text-[0.9375rem] leading-6.5">{says}</p>}
  </>
);
/** 类、属性、关系能在页面上改，策略和活动不能。 */
const penOf = ({ name, label }: { name: string; label: string }) => <Pen name={name} label={label} />;

/** 左边一样，右边一样，一行一条。 */
const LINE = 'flex items-baseline gap-3 py-[3px] text-sm leading-5.5';

/** 同义词和代码里的名字，都搜得到。 */
const Aliases = ({ names }: { names: string[] }) => <Part title="别的说法"><p className="mt-1 text-sm leading-5.5 wrap-anywhere">{names.join('、')}</p></Part>;

/** 出处，和定义在文件的第几行，点开是原文。 */
const Written = ({ source, definition }: { source?: string; definition: Definition | null }) => (source !== undefined || definition !== null) && (
  <Part title="写在">
    {source !== undefined && <p className="mt-1 text-sm leading-5.5 wrap-anywhere">{source}</p>}
    {definition !== null && (
      <Collapsible className="mt-1 text-sm leading-5.5">
        <CollapsibleTrigger className={`group/written -mx-2 flex max-w-full items-center gap-1.5 rounded-full px-2 text-left ${FOCUS}`}>
          <span className="min-w-0 wrap-anywhere">{definition.file}{definition.line > 1 && ` 第 ${definition.line} 行`}</span><ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform duration-300 ease-spring group-data-panel-open/written:rotate-180" />
        </CollapsibleTrigger>
        <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 data-ending-style:h-0 data-starting-style:h-0"><div className="pt-2"><Code>{definition.text}</Code></div></CollapsibleContent>
      </Collapsible>
    )}
  </Part>
);

/** 同一样东西在函数和动作页上能算、能试。 */
const Try = ({ group, name }: { group: Group; name: string }) => (
  <Button variant="line" size="pill" className="mt-6" nativeButton={false} render={<a href={itemAt(group, name)} />}>{group === 'segments' ? '试一位客户' : '分布，试一位客户'}<ArrowRight data-icon="inline-end" /></Button>
);

function ClassDetails({ ontology, term }: { ontology: Ontology; term: OntologyClass }) {
  const { name, parent, unit, conditions, connected, missed } = term;
  const propertiesOf = (cls: string) => ontology.properties.filter((p) => p.of === cls);
  /** 有反方向说法的，从那一头已经列过。 */
  const relationsOf = (cls: string) => [...ontology.relations.filter((r) => r.of === cls).map((r) => ({ r, way: r.inverse === null ? '→' : '⇄', to: r.to })),
    ...ontology.relations.filter((r) => r.to === cls && r.of !== cls && r.inverse === null).map((r) => ({ r, way: '←', to: r.of }))];
  const [properties, relations] = [propertiesOf(name), relationsOf(name)];
  const giverOf = (cls: string | null): string | null => (cls === null || propertiesOf(cls).length + relationsOf(cls).length > 0 ? cls : giverOf(ontology.classes.find((c) => c.name === cls)?.parent ?? null));
  const giver = properties.length + relations.length === 0 ? giverOf(parent) : null;
  const table = `${term.source.replace(/^表 /, '')}.`;
  return (
    <>
      <Head title={term.label} pen={penOf(term)} says={term.comment ?? (missed !== null ? `表里有 ${count(missed)} 笔持有，类上却是空的` : null)}
        kind={<>{parent === null ? term.source : <><Named ontology={ontology} name={parent} />的下级类</>}，{connected ? `${count(term.count)} ${unit}` : '没接数据'}</>} />
      {relations.length > 0 && (
        <Part title="关系">
          <ul className="mt-1">{relations.map(({ r, way, to }) => <li key={r.name} className={LINE}><span className="min-w-0 flex-1"><Named ontology={ontology} name={r.name} /></span><span aria-hidden className="text-muted-foreground">{way}</span><span className="w-26"><Named ontology={ontology} name={to} /></span></li>)}</ul>
        </Part>
      )}
      {properties.length > 0 && (
        <Part title="属性">
          <ul className="mt-1">{properties.map((p) => <li key={p.name} className={LINE}><span className="min-w-0 flex-1"><Named ontology={ontology} name={p.name} /></span><span className="min-w-0 text-right wrap-anywhere text-muted-foreground">{p.source.startsWith(table) ? p.source.slice(table.length) : p.source}</span></li>)}</ul>
        </Part>
      )}
      {giver !== null && <p className="mt-6 text-sm leading-5.5 text-muted-foreground">属性和关系都来自<Named ontology={ontology} name={giver} /></p>}
      {conditions.length > 0 && <Part title="口径"><Points>{conditions.map((text) => <Point key={text} text={text} />)}</Points></Part>}
      <Aliases names={[...term.synonyms, name]} />
      <Written source={parent === null ? undefined : term.source} definition={term.definition} />
      {term.usage.actions.length > 0 && <Uses ontology={ontology} usage={{ functions: [], segments: [], policies: [], campaigns: [], actions: term.usage.actions }} />}
      {conditions.length > 0 && <Try group="segments" name={name} />}
    </>
  );
}

function PropertyDetails({ ontology, term }: { ontology: Ontology; term: OntologyProperty }) {
  const { of, type, unit, limits, values, derivedFrom } = term;
  return (
    <>
      <Head title={term.label} says={term.comment} pen={penOf(term)} kind={<><Named ontology={ontology} name={of} />的属性，{unit === null ? type : `${type}，${unit}`}</>} />
      {limits.length > 0 && <Part title="限制"><p className="mt-1 text-sm leading-5.5">{limits.join('，')}</p></Part>}
      {values.length > 0 && (
        <Part title="取值">
          <ul className="mt-1">
            {values.map(({ name, code, label, comment }) => <li key={code} className="flex items-baseline gap-3 py-1 text-sm leading-5.5"><span className="min-w-0 flex-1">{label}{comment && <span className="block text-[0.8125rem] leading-5 text-muted-foreground">{comment}</span>}</span><span className="text-muted-foreground">{code}</span><span className="-my-2 -ml-2 self-center"><Pen name={name} label={label} /></span></li>)}
          </ul>
        </Part>
      )}
      {derivedFrom !== null && <Part title="换算自"><p className="mt-1 text-sm leading-5.5"><Named ontology={ontology} name={derivedFrom} /></p></Part>}
      <Aliases names={[...term.synonyms, term.name]} />
      <Written source={term.source} definition={term.definition} />
      <Uses ontology={ontology} usage={term.usage} />
      {derivedFrom !== null && <Try group="derived" name={term.name} />}
    </>
  );
}

function RelationDetails({ ontology, term }: { ontology: Ontology; term: OntologyRelation }) {
  const { of, to, inverse } = term;
  return (
    <>
      <Head title={term.label} says={term.comment} pen={penOf(term)} kind={<>关系，<Named ontology={ontology} name={of} /> → <Named ontology={ontology} name={to} /></>} />
      {inverse !== null && <Part title="反过来说"><p className="mt-1 text-sm leading-5.5"><Named ontology={ontology} name={inverse} /></p></Part>}
      <Aliases names={[...term.synonyms, term.name]} />
      <Written source={term.source} definition={term.definition} />
      <Uses ontology={ontology} usage={term.usage} />
    </>
  );
}

/** 策略管哪一种情况。 */
const layerOf = ({ layer }: OntologyPolicy) => (layer === null ? '两种情况都拦' : layer === 'contact' ? '管能不能联系' : '管适不适合');

function PolicyDetails({ ontology, term }: { ontology: Ontology; term: OntologyPolicy }) {
  const { appliesTo, conditions, campaigns } = term;
  return (
    <>
      <Head title={term.label} says={term.comment} kind={<><Named ontology={ontology} name="Policy" />，{layerOf(term)}</>} />
      <Part title="适用的活动类"><p className="mt-1 text-sm leading-5.5"><Named ontology={ontology} name={appliesTo} /></p></Part>
      <Part title="条件"><Points>{conditions.map((text) => <Point key={text} text={text} />)}</Points></Part>
      <Part title={`管着 ${campaigns.length} 个活动`}><p className="mt-1 text-sm leading-5.5"><Names ontology={ontology} names={campaigns} /></p></Part>
      <Aliases names={[term.name]} />
      <Written definition={term.definition} />
    </>
  );
}

function CampaignDetails({ ontology, term }: { ontology: Ontology; term: OntologyCampaign }) {
  const { rule, version, effective, conditions, usage } = term;
  const own = conditions.filter((c) => c.layer === 'eligibility');
  const policies = ontology.policies.filter((p) => p.campaigns.includes(term.name));
  return (
    <>
      <Head title={term.label} says={term.comment} kind={<><Named ontology={ontology} name={term.class} />，{term.contactable === null ? <Counting /> : count(term.contactable)} 人能联系</>} />
      <p className="mt-2 text-sm leading-5.5 text-muted-foreground">{effective.from} 至 {effective.to}</p>
      <Part title={own[0]?.source ?? '条件'}><Points>{own.map(({ text, quote }) => <Point key={text} text={text}>{quote && `原文：${quote}`}</Point>)}</Points></Part>
      {policies.map((p) => (
        <Part key={p.name} title={<span className="flex flex-wrap justify-between gap-x-3"><Named ontology={ontology} name={p.name} /><span className="font-normal">{layerOf(p)}</span></span>}>
          <Points>{conditions.filter((c) => c.layer !== 'eligibility' && c.source.startsWith(`${p.definition?.file} `)).map(({ text }) => <Point key={text} text={text} />)}</Points>
        </Part>
      ))}
      <Aliases names={[`${rule} 第 ${version} 版`, term.name]} />
      <Written definition={term.definition} />
      {Object.values(usage).some((names) => names.length > 0) && <Uses ontology={ontology} usage={usage} />}
    </>
  );
}

/** 没接数据的类：表里有、没有接上的先列，其余的只有名称。 */
export function Unconnected({ ontology: { classes } }: { ontology: Ontology }) {
  const unconnected = classes.filter((c) => !c.connected);
  const missed = unconnected.filter((c) => c.missed !== null).toSorted((a, b) => b.missed! - a.missed!);
  const bare = unconnected.filter((c) => c.missed === null);
  const names = bare.map((c, i) => <span key={c.name}>{i > 0 && '、'}<To href={termAt(c.name)}>{c.label}</To></span>);
  return (
    <>
      <Head kind={`${classes.length} 个类里没接数据的`} title={missed.length > 0 ? `${missed.length} 个类漏接了` : `${bare.length} 个类只有名称`} says={missed.length > 0 ? '表里有这些持有，类上却是空的' : names} />
      {missed.length > 0 && (
        <ul className="mt-3 border-b">
          {missed.map((c) => <li key={c.name} className="flex justify-between gap-3 border-t py-1 text-sm leading-5.5"><To href={termAt(c.name)}>{c.label}</To><span>{count(c.missed!)} 笔</span></li>)}
        </ul>
      )}
      {missed.length > 0 && bare.length > 0 && <p className="mt-3.5 text-[0.8125rem] leading-5.5 text-muted-foreground">另外 {bare.length} 个只有名称：{names}</p>}
    </>
  );
}
