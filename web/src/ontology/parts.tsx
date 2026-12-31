// 本体页、函数和动作页共用的几块：一节的标题，出处，用在哪里，定义的原文，向服务取内容，等着、取不到、没有这一样时看见什么。
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { ChevronDown, FileText, Hand, Megaphone, Minus, Pencil, ShieldCheck, Sigma, Table2, Users, Workflow } from 'lucide-react';
import type { Definition, Ontology, Usage } from '../../../src/api.ts';
import { Badge } from '#ui/badge';
import { Button } from '#ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '#ui/collapsible';
import { Empty, EmptyHeader, EmptyTitle } from '#ui/empty';
import { Skeleton } from '#ui/skeleton';
import { fetching } from '../http.ts';
import { itemAt, labelIn, NAME, termAt } from './places.ts';

export const count = (n: number): string => n.toLocaleString('en-US');

export const timeOf = (at: string): string => new Date(at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** 能点的都一样：键盘走到时有一圈。 */
export const FOCUS = 'outline-none focus-visible:ring-3 focus-visible:ring-ring/40';

export const Part = ({ title, children }: { title: ReactNode; children: ReactNode }) => (
  <section className="mt-7"><h2 className="text-xs font-medium text-muted-foreground">{title}</h2>{children}</section>
);

/** 打开的那一样叫什么，右边放能对它做的事。 */
export const Title = ({ action, children }: { action?: ReactNode; children: ReactNode }) => (
  <div className="flex flex-wrap items-center gap-x-4 gap-y-3"><h1 className="font-heading text-3xl leading-tight font-semibold">{children}</h1>{action && <div className="ml-auto">{action}</div>}</div>
);

/** 打开的那一样：左边是它自己，右边是旁边要对着看的，没有的就不留。 */
export const Sheet = ({ title, action, about, children, aside }: { title: ReactNode; action?: ReactNode; about: string | null; children: ReactNode; aside: ReactNode }) => (
  <div className={`grid animate-in duration-300 fade-in ${aside ? 'xl:min-h-full xl:grid-cols-[minmax(0,1fr)_22rem]' : 'mx-auto max-w-4xl'}`}>
    <div className="px-6 py-6 md:px-9 md:py-8">
      <Title action={action}>{title}</Title>
      {about && <p className="mt-2.5 text-base leading-relaxed text-muted-foreground">{about}</p>}
      {children}
    </div>
    {aside && <aside className="m-3 rounded-3xl bg-background px-6 pt-0 pb-6 max-xl:mt-0 xl:ml-0">{aside}</aside>}
  </div>
);

export const Points = ({ children }: { children: ReactNode }) => <ul className="mt-2 flex flex-col gap-2.5 text-sm">{children}</ul>;
/** 一条条件。children 是它的依据，小一号写在下面。 */
export const Point = ({ text, children }: { text: string; children?: ReactNode }) => (
  <li className="flex gap-2.5"><Minus className="mt-0.5 size-4 shrink-0 text-muted-foreground" /><span className="min-w-0">{text}{children && <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{children}</span>}</span></li>
);

/** 定义的原文。太长的行折到下一行，比这一行多缩进两格。 */
export const Code = ({ children }: { children: string }) => (
  <pre className="font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap">
    {children.split('\n').map((line, i) => {
      const indent = line.search(/\S|$/) + 2;
      return <span key={i} className="block" style={{ paddingLeft: `${indent}ch`, textIndent: `-${indent}ch` }}>{line}{'\n'}</span>;
    })}
  </pre>
);

/** 数据从哪里来，点开是定义的原文。太长的在斜杠和点后面折行。 */
export function Origin({ source, definition }: { source: string; definition: Definition | null }) {
  const Icon = source.startsWith('由') ? Workflow : source.includes('/') ? FileText : Table2;
  const line = <><Icon className="size-4 shrink-0 text-muted-foreground" /><span className="min-w-0">{source.split(/(?<=[/.])/).map((part, i) => <Fragment key={i}>{part}<wbr /></Fragment>)}</span></>;
  if (definition === null) return <p className="mt-5 flex items-center gap-2 rounded-3xl bg-muted/60 px-4 py-2.5 text-sm">{line}</p>;
  return (
    <Collapsible className="mt-5 rounded-3xl bg-muted/60 text-sm">
      <CollapsibleTrigger className={`group/origin flex w-full items-center gap-2 rounded-3xl px-4 py-2.5 text-left ${FOCUS}`}>
        {line}<span className="ml-auto shrink-0 text-xs text-muted-foreground">定义</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform duration-300 ease-spring group-data-panel-open/origin:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 data-ending-style:h-0 data-starting-style:h-0">
        <div className="px-4 pt-1 pb-4"><p className="mb-2 text-xs text-muted-foreground">{definition.file}{definition.line > 1 && ` 第 ${definition.line} 行`}</p><Code>{definition.text}</Code></div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** 去改这一条。 */
export const Edit = ({ href, label = '修改' }: { href: string; label?: string }) => <Button variant="secondary" nativeButton={false} render={<a href={href} />}><Pencil data-icon="inline-start" />{label}</Button>;

const KINDS = [
  ['functions', '个函数', Sigma], ['segments', '个客群', Users], ['policies', '条策略', ShieldCheck], ['campaigns', '个活动', Megaphone], ['actions', '个动作', Hand],
] as const;

/** 用在哪些函数、客群、策略、活动、动作里，点一个就过去。stay 是留在函数和动作页，客群在两页上都有。 */
export function Uses({ ontology, usage, verb = '用在', stay = false }: { ontology: Ontology; usage: Usage; verb?: string; stay?: boolean }) {
  const used = KINDS.filter(([kind]) => usage[kind].length > 0);
  const hrefOf = (kind: keyof Usage, name: string) => (kind === 'functions' ? itemAt(kind, name, ontology.functions.find((f) => f.name === name)?.initial)
    : kind === 'actions' || (kind === 'segments' && stay) ? itemAt(kind, name) : termAt(name));
  return (
    <Part title={used.length === 0 ? '还没有口径或动作用到' : `${verb} ${used.map(([kind, what]) => `${usage[kind].length} ${what}`).join('、')}`}>
      {used.map(([kind, , Icon]) => (
        <div key={kind} className="mt-3 flex gap-3">
          <Icon className="mt-1 size-4 shrink-0 text-muted-foreground" />
          <p className="flex flex-wrap gap-1.5">{usage[kind].map((name) => <Tag key={name} href={hrefOf(kind, name)}>{labelIn(ontology, name)}</Tag>)}</p>
        </div>
      ))}
    </Part>
  );
}

export const Tag = ({ href, children }: { href: string; children: ReactNode }) => (
  <Badge variant="secondary" className="h-6 px-2.5 transition-[background-color,scale] duration-300 ease-spring hover:bg-primary! hover:text-primary-foreground active:scale-94" render={<a href={href} />}>{children}</Badge>
);

/**
 * 向服务取内容。key 变了就重新取，新的到了才换掉旧的；取不到的给出原因。ask 是空的就不取。
 * 本体是回到这个标签页时重新取的，那时发布、基准日都可能换过，跟着再取一次。
 */
export function useAnswer<T>(ontology: Ontology, key: string, ask: (() => Promise<T>) | null) {
  const [state, setState] = useState<{ answer: T | null; trouble: string | null; waiting: boolean }>({ answer: null, trouble: null, waiting: false });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (ask === null) return;
    setState((s) => ({ ...s, waiting: true }));
    return fetching(ask, (answer) => setState({ answer, trouble: null, waiting: false }), (trouble) => setState({ answer: null, trouble, waiting: false }));
  }, [ontology, key, tries]);
  return { ...state, retry: () => setTries(tries + 1) };
}

/** 等新的时候，旧的淡下去。来得快就看不出来。 */
export const fading = (waiting: boolean): string => `transition-opacity ${waiting ? 'opacity-40 delay-300 duration-300' : ''}`;
/** 头一次等，占着地方。来得快就看不见。 */
export const Pending = ({ className }: { className: string }) => <div className={`grid animate-in delay-300 duration-500 fill-mode-both fade-in ${className}`}><Skeleton className="rounded-4xl" /></div>;

export const Trouble = ({ children, onRetry }: { children: string; onRetry: () => void }) => (
  <p className="mt-7 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-destructive">{children}<Button variant="outline" size="sm" onClick={onRetry}>重试</Button></p>
);

/** 点了没有做成，写明原因。几条的一条一行。 */
export const Failed = ({ children }: { children: string }) => <p role="alert" className="mt-5 rounded-3xl bg-destructive/10 px-5 py-4 text-sm whitespace-pre-line wrap-anywhere text-destructive">{children}</p>;

/** 地址里写的那一样，这个发布里没有：换过发布，或者写错了。 */
export const Missing = ({ ontology, name }: { ontology: Ontology; name: string }) => (
  <Empty><EmptyHeader><EmptyTitle><span className="inline-block">发布 {ontology.release} 里没有</span> <span className="inline-block wrap-anywhere">{name}</span></EmptyTitle></EmptyHeader></Empty>
);

/** 标签页的标题。没有打开哪一样的是空的。 */
export const useTitle = (label: string | null): void => useEffect(() => { document.title = label === null ? NAME : `${label} · ${NAME}`; }, [label]);
