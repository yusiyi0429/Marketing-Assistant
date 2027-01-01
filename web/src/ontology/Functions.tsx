// 函数和动作页：左边四组，右边是打开的那一样怎么定义、客户怎么分布、用在哪几处，也可以拿一位客户试。
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { ArrowLeft, ArrowRight, Hand, Sigma, Timer, Users } from 'lucide-react';
import type { Ontology, OntologyAction, OntologyClass, OntologyFunction, OntologyProperty, Operator, Spread } from '../../../src/api.ts';
import { Badge } from '#ui/badge';
import { Button } from '#ui/button';
import { Card } from '#ui/card';
import { EDGES } from '../Header.tsx';
import { get } from '../http.ts';
import { Editing } from './Editing.tsx';
import { Code, count, Edit, fading, FOCUS, Missing, Part, Pending, Point, Points, Sheet, Tag, Trouble, useAnswer, Uses, useTitle } from './parts.tsx';
import { editAt, GROUPS, isSegment, itemAt, labelIn, nameOf, SUBJECT, termAt, type Group, type Place } from './places.ts';
import { Chart, Steps } from './Spread.tsx';
import { Trial } from './Trial.tsx';

const ICONS = { functions: Sigma, segments: Users, derived: Timer, actions: Hand };

/** 左边的一行。side 是用在几处、有多少人，或者是哪个类的。 */
type Entry = { name: string; label: string; side: string; href: string };
const entriesIn = (o: Ontology): Record<Group, Entry[]> => ({
  functions: o.functions.map(({ name, label, initial, calls }) => ({ name, label: nameOf(label), side: `${calls.length} 处`, href: itemAt('functions', name, initial) })),
  segments: o.classes.filter(isSegment).map((c) => ({ name: c.name, label: c.label, side: `${count(c.count)} ${c.unit}`, href: itemAt('segments', c.name) })),
  derived: o.properties.filter((p) => p.derivedFrom !== null).map((p) => ({ name: p.name, label: p.label, side: labelIn(o, p.of), href: itemAt('derived', p.name) })),
  actions: o.actions.map((a) => ({ name: a.name, label: a.label, side: [...new Set(a.writes.map((x) => labelIn(o, x.class)))].join('、'), href: itemAt('actions', a.name) })),
});

/** 客群和函数改的是文件的原文，换算填表。动作不能在页面上改。 */
const targetOf = (o: Ontology, group: Group, name: string): string | null =>
  (group === 'derived' ? name : group === 'actions' ? null : (group === 'functions' ? o.functions : o.classes).find((x) => x.name === name)?.definition?.file ?? null);

/** editor 是签入的人，正在改打开的这一样；只是看的是空的。 */
export function FunctionsPage({ ontology, place, trial, editor }: { ontology: Ontology; place: Extract<Place, { page: 'functions' }>; trial: TrialProps; editor: Operator | null }) {
  const entries = entriesIn(ontology);
  const groups = (Object.keys(GROUPS) as Group[]).filter((g) => entries[g].length > 0); // 早先的发布里没有函数和动作
  const picked = place.name !== null;
  // 宽屏右边不空着，先放第一个
  const [group, name] = picked ? [place.group!, place.name!] : [groups[0]!, entries[groups[0]!][0]!.name];
  const known = entries[group].find((e) => e.name === name);
  const target = editor && known ? targetOf(ontology, group, name) : null;
  useTitle(picked && known ? known.label : null);
  const nav = useRef<HTMLElement>(null);
  useEffect(() => { if (picked) void nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }); }, [group, name]);
  return (
    <main className={`mx-auto grid w-full max-w-[96rem] flex-1 gap-6 pb-4 md:pb-6 lg:min-h-0 lg:grid-cols-[16.5rem_minmax(0,1fr)] xl:grid-cols-[19rem_minmax(0,1fr)] ${EDGES}`}>
      <nav ref={nav} aria-label="函数和动作" className={`-m-2 min-h-0 overflow-y-auto p-2 ${picked ? 'max-lg:hidden' : ''}`}>
        {groups.map((g) => {
          const Icon = ICONS[g];
          return (
            <section key={g} className="mb-2">
              <h2 className="flex h-8 items-center px-4 text-xs font-medium text-muted-foreground">{GROUPS[g]}</h2>
              {entries[g].map((e) => {
                const on = g === group && e.name === name;
                return (
                  <a key={e.name} href={e.href} aria-current={on ? 'true' : undefined}
                    className={`flex h-11 items-center gap-3 rounded-full px-4 text-sm font-medium transition-colors lg:h-9 ${FOCUS} ${on ? 'lg:bg-card lg:shadow-md lg:ring-1 lg:shadow-shade/5 lg:ring-foreground/5' : 'hover:bg-muted/60'}`}>
                    <Icon className="size-4 shrink-0 text-muted-foreground" /><span className="truncate">{e.label}</span><span className="ml-auto text-xs font-normal whitespace-nowrap text-muted-foreground">{e.side}</span>
                  </a>
                );
              })}
            </section>
          );
        })}
      </nav>
      <Card key={`${group}/${name}/${target}`} className={`block min-h-0 gap-0 overflow-y-auto py-0 shadow-xl shadow-shade/5 ${picked ? '' : 'max-lg:hidden'}`}>
        {target === null && <Button variant="ghost" size="sm" className="mt-5 ml-4 lg:hidden" nativeButton={false} render={<a href="#/functions" />}><ArrowLeft data-icon="inline-start" />全部</Button>}
        {editor && target !== null ? <div className="mx-auto max-w-4xl animate-in px-6 py-6 duration-300 fade-in md:px-9 md:py-8"><Editing target={target} operator={editor} back={known!.href} /></div> : known ? <Opened ontology={ontology} group={group} name={name} params={place.params} trial={trial} /> : <Missing ontology={ontology} name={name} />}
      </Card>
    </main>
  );
}

/** 打开的那一样。左边列着的才到得了这里，一定找得到。 */
function Opened({ ontology, group, name, params, trial }: { ontology: Ontology; group: Group; name: string; params: Record<string, number>; trial: TrialProps }) {
  const from = <T extends { name: string }>(list: T[]) => list.find((x) => x.name === name)!;
  switch (group) {
    case 'functions': return <FunctionItem ontology={ontology} item={from(ontology.functions)} params={params} trial={trial} />;
    case 'segments': return <SegmentItem ontology={ontology} item={from(ontology.classes)} trial={trial} />;
    case 'derived': return <DerivedItem ontology={ontology} item={from(ontology.properties)} trial={trial} />;
    case 'actions': return <ActionItem ontology={ontology} item={from(ontology.actions)} />;
  }
}

type TrialProps = Pick<ComponentProps<typeof Trial>, 'customer' | 'onCustomer'>;

/** 从哪里算起、怎么算、算出来怎么分布。 */
function Distribution({ ontology, path, from, what }: { ontology: Ontology; path: string; from: string; what: string }) {
  const { answer, trouble, waiting, retry } = useAnswer(ontology, path, () => get<Spread>(path));
  if (trouble !== null) return <Trouble onRetry={retry}>{trouble}</Trouble>;
  if (answer === null) return <Pending className="mt-7 h-80" />;
  return <div className={fading(waiting)}><div className="mt-7"><Steps steps={[from, ...answer.steps]} /></div><div className="mt-8"><Chart spread={answer} what={what} /></div></div>;
}

const SourceFile = ({ definition }: { definition: { file: string; text: string } | null }) => definition && (
  <div className="mt-9 rounded-3xl bg-background px-6 pt-4 pb-5"><p className="mb-2.5 text-xs text-muted-foreground">{definition.file}</p><Code>{definition.text}</Code></div>
);

function FunctionItem({ ontology, item, params, trial }: { ontology: Ontology; item: OntologyFunction; params: Record<string, number>; trial: TrialProps }) {
  const given = Object.fromEntries(item.params.map(({ name }) => [name, Number.isInteger(params[name]) ? params[name]! : item.initial[name]!]));
  const path = `/api/ontology/functions/${item.name}`;
  const query = new URLSearchParams(Object.entries(given).map(([k, v]) => [k, String(v)])).toString();
  // 名称里 {days} 这样的地方换成能改的数。改一个数不算走一步，后退还是回到上一样
  const title = item.label.split(/\{(\w+)\}/).map((part, i) => {
    const param = item.params.find((p) => i % 2 === 1 && p.name === part);
    return param ? <Param key={part} {...param} value={given[part]!} onChange={(n) => location.replace(itemAt('functions', item.name, { ...given, [part]: n }))} /> : part.trim();
  });
  return (
    <Sheet title={title} action={<Edit href={editAt(`functions/${item.name}.yaml`, item.name)} />} about={item.comment} aside={
      <>
        <Part title={item.calls.length === 0 ? '还没有口径用到' : `用在 ${item.calls.length} 处`}>
          <ul className="mt-1">
            {item.calls.map(({ kind, name, text }, i) => (
              <li key={i}>
                <a href={kind === 'segment' ? itemAt('segments', name) : termAt(name)} className={`group/call -mx-3 flex items-center gap-3 rounded-2xl px-3 py-2 text-sm transition-colors hover:bg-card ${FOCUS}`}>
                  <span className="min-w-0"><span className="block font-medium">{labelIn(ontology, name)}</span><span className="mt-0.5 block text-xs text-muted-foreground">{text}</span></span>
                  <ArrowRight className="ml-auto size-4 shrink-0 -translate-x-1 text-muted-foreground opacity-0 transition-[opacity,translate] duration-300 ease-spring group-hover/call:translate-x-0 group-hover/call:opacity-100" />
                </a>
              </li>
            ))}
          </ul>
        </Part>
        <Trial ontology={ontology} path={`${path}/trial`} params={given} {...trial} />
      </>
    }>
      <Distribution ontology={ontology} path={`${path}/spread?${query}`} from="客户" what="位客户" />
      <SourceFile definition={item.definition} />
    </Sheet>
  );
}

/** 名称里的参数，直接改。回车、离开、按上下键都算改好了，超出范围的收到边上。 */
function Param({ label, min, max, value, onChange }: { label: string; min: number; max: number; value: number; onChange: (n: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  const [settled, setSettled] = useState(value);
  if (settled !== value) { // 后退、点别处的链接，也会换一个数
    setSettled(value);
    setDraft(String(value));
  }
  const settle = (n: number) => {
    const next = draft === '' ? value : Math.max(min, Math.min(max, n));
    setDraft(String(next));
    if (next !== value) onChange(next);
  };
  return (
    <input aria-label={label} inputMode="numeric" autoComplete="off" value={draft} style={{ width: `${draft.length + 1.7}ch` }}
      onChange={(e) => setDraft(e.target.value.replace(/\D/g, '').slice(0, 3))} onBlur={() => settle(Number(draft))}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        settle(Number(draft) + (e.key === 'ArrowUp' ? 1 : -1));
      }}
      className="mx-2 inline-block h-11 min-w-14 rounded-full bg-brand-soft text-center font-heading font-semibold ring-2 ring-brand outline-none focus-visible:ring-4" />
  );
}

function SegmentItem({ ontology, item, trial }: { ontology: Ontology; item: OntologyClass; trial: TrialProps }) {
  const all = ontology.classes.find((c) => c.name === SUBJECT)!.count; // 客群的上级可能是另一个客群
  const share = all === 0 ? 0 : (100 * item.count) / all;
  return (
    <Sheet title={item.label} action={item.definition && <Edit href={editAt(item.definition.file, item.name)} label="改口径" />} about={item.comment} aside={<><Uses ontology={ontology} usage={item.usage} stay /><Trial ontology={ontology} path={`/api/ontology/segments/${item.name}/trial`} params={{}} {...trial} /></>}>
      <p className="mt-8 flex flex-wrap items-baseline gap-x-3"><span className="font-heading text-4xl font-semibold">{count(item.count)} <span className="text-lg">{item.unit}</span></span><span className="text-sm text-muted-foreground">占全部客户的 {share.toFixed(1)}%</span></p>
      <p className="mt-4 h-3.5 rounded-full bg-muted" aria-hidden><span style={{ width: `${share}%` }} className="block h-full min-w-3.5 rounded-full bg-foreground" /></p>
      <Part title="口径"><Points>{item.conditions.map((text) => <Point key={text} text={text} />)}</Points></Part>
      <SourceFile definition={item.definition} />
    </Sheet>
  );
}

function DerivedItem({ ontology, item, trial }: { ontology: Ontology; item: OntologyProperty; trial: TrialProps }) {
  const path = `/api/ontology/derived/${item.name}`;
  const of = ontology.classes.find((c) => c.name === item.of)!;
  return (
    <Sheet title={item.label} action={<Edit href={`${itemAt('derived', item.name)}/edit`} />} about={item.comment} aside={<><Uses ontology={ontology} usage={item.usage} stay /><Trial ontology={ontology} path={`${path}/trial`} params={{}} {...trial} /></>}>
      <Distribution ontology={ontology} path={`${path}/spread`} from={of.label} what={of.name === SUBJECT ? '位客户' : `条${of.label}`} />
      <SourceFile definition={item.definition} />
    </Sheet>
  );
}

function ActionItem({ ontology, item }: { ontology: Ontology; item: OntologyAction }) {
  return (
    <Sheet title={item.label} about={item.comment} aside={<Uses ontology={ontology} usage={item.readers} verb="写进去以后，用在" stay />}>
      <p className="mt-5 flex flex-wrap gap-1.5"><Badge variant="secondary" className="h-7 px-3">客户经理提交</Badge><Badge variant={item.assistant ? 'secondary' : 'outline'} className="h-7 px-3">{item.assistant ? '助手可以提议' : '助手不提议'}</Badge></p>
      {item.params.length > 0 && (
        <Part title="要填的">
          <ul className="mt-2 flex flex-col gap-3 text-sm">
            {item.params.map(({ label, optional, choices }) => (
              <li key={label} className="flex flex-wrap items-center gap-x-3 gap-y-1.5"><span className="font-medium">{label}</span>{optional && <span className="text-xs text-muted-foreground">可以不填</span>}{choices.length > 0 && <span className="flex flex-wrap gap-1.5">{choices.map((c) => <Badge key={c} variant="outline" className="h-6 px-2.5">{c}</Badge>)}</span>}</li>
            ))}
          </ul>
        </Part>
      )}
      {item.requires.length > 0 && <Part title="这时不能提交"><Points>{item.requires.map((text) => <Point key={text} text={text} />)}</Points></Part>}
      {item.writes.map((x, i) => (
        <Part key={i} title={<>{x.kind === 'update' ? '修改' : '新增一条'}<span className="ml-2 inline-block"><Tag href={termAt(x.class)}>{labelIn(ontology, x.class)}</Tag></span></>}>
          <ul className="mt-2 grid grid-cols-[max-content_minmax(0,1fr)_auto] gap-x-6 text-sm">
            {x.set.map(({ property, column, value }) => (
              <li key={property} className="col-span-3 grid min-h-9 grid-cols-subgrid items-center"><a href={termAt(property)} className={`rounded-full font-medium hover:underline ${FOCUS}`}>{labelIn(ontology, property)}</a><span>{item.params.some((p) => p.label === value) && '填写的'}{value}</span><span className="text-xs text-muted-foreground max-sm:hidden">{column}</span></li>
            ))}
          </ul>
        </Part>
      ))}
      <SourceFile definition={item.definition} />
    </Sheet>
  );
}
