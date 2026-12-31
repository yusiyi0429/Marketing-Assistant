// 右边的详情：打开的是一个类、属性、关系、策略还是活动，各看各的。都有定义、出处、用在哪里。
import type { ReactNode } from 'react';
import { ArrowRight, ChevronRight, Pencil } from 'lucide-react';
import type { Ontology, OntologyCampaign, OntologyClass, OntologyPolicy, OntologyProperty, OntologyRelation } from '../../../src/api.ts';
import { Badge } from '#ui/badge';
import { Button } from '#ui/button';
import { count, FOCUS, Origin, Part, Point, Points, Tag, Uses } from './parts.tsx';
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

/** 上面几级，从最上面的到直接的上级。 */
const above = (ontology: Ontology, name: string | null): string[] => (name === null ? [] : [...above(ontology, ontology.classes.find((c) => c.name === name)?.parent ?? null), name]);

const Pen = ({ name, label }: { name: string; label: string }) => (
  <Button variant="ghost" size="icon-sm" className="shrink-0 text-muted-foreground" aria-label={`改${label}`} title="修改" nativeButton={false} render={<a href={editAt(name)} />}><Pencil /></Button>
);

/** 策略和活动在页面上改不了，它们没有同义词。 */
function Heading({ ontology, trail, term, side }: { ontology: Ontology; trail: string[]; term: { name: string; label: string; comment: string | null; synonyms?: string[] }; side: ReactNode }) {
  return (
    <>
      {trail.length > 0 && (
        <p className="mb-1.5 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          {trail.map((name) => <span key={name} className="flex items-center gap-1"><a href={termAt(name)} className={`rounded-full hover:text-foreground ${FOCUS}`}>{labelIn(ontology, name)}</a><ChevronRight className="size-3" /></span>)}
        </p>
      )}
      <div className="flex items-start justify-between gap-2"><h1 className="font-heading text-3xl leading-tight font-semibold text-balance">{term.label}</h1>{term.synonyms && <Pen name={term.name} label={term.label} />}</div>
      <p className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-4 text-sm text-muted-foreground"><span className="wrap-anywhere">{term.name}</span><span>{side}</span></p>
      {term.comment && <p className="mt-3 text-sm leading-relaxed">{term.comment}</p>}
      {(term.synonyms ?? []).length > 0 && <p className="mt-2 text-sm text-muted-foreground">也叫 {term.synonyms!.join('、')}</p>}
    </>
  );
}

const Row = ({ href, name, about, from }: { href: string; name: string; about: ReactNode; from: string }) => (
  <li>
    <a href={href} className={`-mx-3 flex items-baseline gap-2 rounded-2xl px-3 py-2 text-sm transition-colors hover:bg-muted/60 ${FOCUS}`}>
      <span className="font-medium whitespace-nowrap">{name}</span><span className="text-xs whitespace-nowrap text-muted-foreground">{about}</span><span title={from} className="ml-auto min-w-0 truncate text-right text-xs text-muted-foreground">{from}</span>
    </a>
  </li>
);

/** 同一样东西在函数和动作页上能算、能试。 */
const Try = ({ group, name }: { group: Group; name: string }) => (
  <Button variant="secondary" className="mt-5 w-full justify-between px-4" nativeButton={false} render={<a href={itemAt(group, name)} />}>{group === 'segments' ? '试一位客户' : '分布，试一位客户'}<ArrowRight /></Button>
);

function ClassDetails({ ontology, term }: { ontology: Ontology; term: OntologyClass }) {
  const { name, parent, unit, conditions } = term;
  const properties = ontology.properties.filter((p) => p.of === name);
  const relations = ontology.relations.filter((r) => r.of === name);
  const incoming = ontology.relations.filter((r) => r.to === name && r.inverse === null); // 有反方向说法的，上面已经列过
  return (
    <>
      <Heading ontology={ontology} trail={above(ontology, parent)} term={term} side={`${count(term.count)} ${unit}`} />
      <Origin source={term.source} definition={term.definition} />
      {conditions.length > 0 && <><Part title="口径"><Points>{conditions.map((text) => <Point key={text} text={text} />)}</Points></Part><Try group="segments" name={name} /></>}
      {properties.length > 0 && (
        <Part title="属性"><ul className="mt-1">{properties.map((p) => <Row key={p.name} href={termAt(p.name)} name={p.label} about={p.unit ?? p.type} from={p.source} />)}</ul></Part>
      )}
      {relations.length + incoming.length > 0 && (
        <Part title="关系">
          <ul className="mt-1">
            {relations.map((r) => <Row key={r.name} href={termAt(r.name)} name={r.label} about={<>到 {labelIn(ontology, r.to)}</>} from={r.source} />)}
            {incoming.map((r) => <Row key={r.name} href={termAt(r.name)} name={r.label} about={<>来自 {labelIn(ontology, r.of)}</>} from={r.source} />)}
          </ul>
        </Part>
      )}
      <Uses ontology={ontology} usage={term.usage} />
    </>
  );
}

function PropertyDetails({ ontology, term }: { ontology: Ontology; term: OntologyProperty }) {
  const { of, type, unit, limits, values, derivedFrom } = term;
  return (
    <>
      <Heading ontology={ontology} trail={above(ontology, of)} term={term} side={unit === null ? type : `${type}，${unit}`} />
      <Origin source={term.source} definition={term.definition} />
      {derivedFrom !== null && <Try group="derived" name={term.name} />}
      {limits.length > 0 && <Part title="限制"><p className="mt-2.5 flex flex-wrap gap-1.5">{limits.map((text) => <Badge key={text} variant="outline" className="h-6 px-2.5">{text}</Badge>)}</p></Part>}
      {values.length > 0 && (
        <Part title="取值">
          <ul className="mt-2 flex flex-col gap-2.5 text-sm">
            {values.map(({ name, code, label, comment }) => <li key={code} className="flex items-baseline gap-4"><span className="min-w-0">{label}{comment && <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{comment}</span>}</span><span className="ml-auto text-xs text-muted-foreground">{code}</span><span className="-my-2 -ml-2 self-center"><Pen name={name} label={label} /></span></li>)}
          </ul>
        </Part>
      )}
      {derivedFrom !== null && <Part title="换算自"><p className="mt-2.5"><Tag href={termAt(derivedFrom)}>{labelIn(ontology, derivedFrom)}</Tag></p></Part>}
      <Uses ontology={ontology} usage={term.usage} />
    </>
  );
}

function RelationDetails({ ontology, term }: { ontology: Ontology; term: OntologyRelation }) {
  const { of, to, inverse } = term;
  return (
    <>
      <Heading ontology={ontology} trail={above(ontology, of)} term={term} side="关系" />
      <p className="mt-5 flex flex-wrap items-center gap-2 text-sm font-medium">
        {[of, to].map((name, i) => <span key={i} className="flex items-center gap-2">{i > 0 && <ArrowRight className="size-4 text-muted-foreground" />}<Button variant="outline" nativeButton={false} render={<a href={termAt(name)} />}>{labelIn(ontology, name)}</Button></span>)}
      </p>
      <Origin source={term.source} definition={term.definition} />
      {inverse !== null && <Part title="反过来说"><p className="mt-2.5"><Tag href={termAt(inverse)}>{labelIn(ontology, inverse)}</Tag></p></Part>}
      <Uses ontology={ontology} usage={term.usage} />
    </>
  );
}

/** 策略管哪一种情况。 */
const Layer = ({ layer }: OntologyPolicy) => (
  <Badge variant="outline" className="h-6 px-2.5">{layer === null ? '两种情况都拦' : layer === 'contact' ? '能联系' : '适合'}</Badge>
);

function PolicyDetails({ ontology, term }: { ontology: Ontology; term: OntologyPolicy }) {
  const { appliesTo, conditions, campaigns } = term;
  return (
    <>
      <Heading ontology={ontology} trail={['Policy']} term={term} side="策略" />
      {term.definition && <Origin source={term.definition.file} definition={term.definition} />}
      <Part title="适用的活动类"><p className="mt-2.5"><Tag href={termAt(appliesTo)}>{labelIn(ontology, appliesTo)}</Tag></p></Part>
      <Part title="属于哪一层"><p className="mt-2.5"><Layer {...term} /></p></Part>
      <Part title="条件"><Points>{conditions.map((text) => <Point key={text} text={text} />)}</Points></Part>
      <Part title={`管着 ${campaigns.length} 个活动`}><p className="mt-2.5 flex flex-wrap gap-1.5">{campaigns.map((name) => <Tag key={name} href={termAt(name)}>{labelIn(ontology, name)}</Tag>)}</p></Part>
    </>
  );
}

function CampaignDetails({ ontology, term }: { ontology: Ontology; term: OntologyCampaign }) {
  const { rule, version, effective, conditions } = term;
  const own = conditions.filter((c) => c.layer === 'eligibility');
  const policies = ontology.policies.filter((p) => p.campaigns.includes(term.name));
  return (
    <>
      <Heading ontology={ontology} trail={above(ontology, term.class)} term={term} side={`${rule} 第 ${version} 版`} />
      <p className="mt-2 text-sm text-muted-foreground">{effective.from} 至 {effective.to}</p>
      {term.definition && <Origin source={term.definition.file} definition={term.definition} />}
      <Part title={own[0]?.source ?? '条件'}><Points>{own.map(({ text, quote }) => <Point key={text} text={text}>{quote && `原文：${quote}`}</Point>)}</Points></Part>
      {policies.map((p) => {
        const from = conditions.filter((c) => c.layer !== 'eligibility' && c.source.startsWith(`${p.definition?.file} `));
        const title = <span className="flex flex-wrap items-center justify-between gap-2"><a href={termAt(p.name)} className={`inline-flex items-center gap-1 rounded-full hover:text-foreground ${FOCUS}`}>{p.label}<ChevronRight className="size-3" /></a><Layer {...p} /></span>;
        return <Part key={p.name} title={title}><Points>{from.map(({ text }) => <Point key={text} text={text} />)}</Points></Part>;
      })}
    </>
  );
}
