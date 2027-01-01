// 名单：一个活动名下还能联系的客户，左边是排好的先后，右边是选中的这一位为什么在这里。先后照服务给的，页面不重排。
import { memo, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { ArrowLeft, ChevronUp, Phone, PhoneMissed, UserRoundCheck } from 'lucide-react';
import { cn } from 'cn';
import type { CallList, Candidacy, Candidate, Operator } from '../../src/api.ts';
import { Badge } from '#ui/badge';
import { Button, buttonVariants } from '#ui/button';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '#ui/empty';
import { Skeleton } from '#ui/skeleton';
import type { Desk } from './call.ts';
import { Checks, Evidence } from './Evidence.tsx';
import { dayOf, rounded } from './format.ts';
import { fetching, post } from './http.ts';
import { useLatest } from './latest.ts';
import { following, HOME } from './places.ts';

/** 各活动的名单接着该看哪几位。谈完一位回来，从下一位接着。 */
export type Queues = RefObject<Map<string, string[]>>;

/** 用方向键一路往下时，停下来才去问这一位。 */
const SETTLE_MS = 150;

export function List({ operator, campaign, queues, desk }: { operator: Operator; campaign: string; queues: Queues; desk: Desk }) {
  const path = `/api/operators/${operator.id}/campaigns/${campaign}/customer`;
  const { answer: list, trouble, waiting, again } = useLatest<CallList>(`${path}s`);
  /** 自己点的那一位。没有点过的，看接着该看的几位里还在名单里的第一位。 */
  const [picked, setPicked] = useState<string | null>(null);
  const [refused, setRefused] = useState<{ customer: string; reason: string } | null>(null);
  const customers = list?.customers ?? [];
  const ids = customers.map((c) => c.customer_id);
  const upNext = queues.current.get(campaign)?.find((id) => ids.includes(id)) ?? ids[0] ?? null;
  const selected = picked ?? upNext;
  const at = selected === null ? -1 : ids.indexOf(selected);

  const pick = (id: string) => {
    queues.current.set(campaign, [id, ...following(ids, id)]);
    setPicked(id);
    setRefused(null);
  };
  /** 打之前服务再核对一遍。拦下来的留在这一位，写明原因，名单重新取。 */
  const contact = async (id: string) => {
    queues.current.set(campaign, following(ids, id));
    setRefused(null);
    const reason = await desk.start(id, { from: 'list', campaign });
    if (reason === null) return;
    setPicked(id);
    setRefused({ customer: id, reason });
    again();
  };

  if (list === null) return trouble === null ? <Waiting /> : <Shell><Back /><p role="alert" className="text-sm text-destructive">{trouble}</p></Shell>;
  const { label, valid_to: until, days_left: days, quota_left: quota, order } = list;
  return (
    <Shell busy={waiting}>
      <header className="flex flex-wrap items-center gap-x-6 gap-y-1 md:col-span-2">
        <Back />
        <h1 className="min-w-0 flex-1 font-heading text-[1.6875rem] leading-9.5 md:flex-none">{label}</h1>
        <p className="flex flex-wrap gap-x-4 text-sm text-muted-foreground max-md:basis-full"><span className="font-medium text-foreground">还能联系 {customers.length} 位</span><span title={`${until} 截止`}>{days === 0 ? '今天截止' : `还剩 ${days} 天，${dayOf(until)}截止`}</span><span>{quota === null ? '不限名额' : `剩余名额 ${rounded(quota)}`}</span></p>
      </header>
      {customers.length === 0 && picked === null ? (
        <div className="border-t border-foreground md:col-span-2"><Empty className="py-20"><EmptyHeader><EmptyMedia variant="icon" className="size-16 rounded-full [&_svg]:size-7"><UserRoundCheck /></EmptyMedia><EmptyTitle className="text-xl">{quota === 0 ? '名额已经用完了' : '没有还能联系的客户'}</EmptyTitle></EmptyHeader></Empty></div>
      ) : (
        <>
          <Customers customers={customers} order={order} selected={selected} at={at} upNext={upNext} waiting={waiting} onPick={pick} />
          {selected !== null && (
            <Detail key={selected} ask={() => post<Candidacy>(path, { customer_id: selected })} customer={selected} place={at < 0 ? null : `第 ${at + 1} 位，共 ${customers.length} 位`}
              refused={refused?.customer === selected ? refused.reason : null} connecting={desk.connecting === selected} onContact={() => void contact(selected)} />
          )}
        </>
      )}
    </Shell>
  );
}

const Shell = ({ busy = false, children }: { busy?: boolean; children: ReactNode }) => (
  <main aria-busy={busy} className="mx-auto grid w-full max-w-[96rem] flex-1 animate-in content-start gap-x-8 gap-y-5 px-[clamp(1.25rem,3.4vw,3rem)] pt-3 duration-400 fade-in md:min-h-0 md:grid-cols-[minmax(0,1fr)_21rem] md:grid-rows-[auto_minmax(0,1fr)] md:content-stretch md:pb-8 xl:grid-cols-[minmax(0,1fr)_30rem]">{children}</main>
);
const Back = () => <a href={HOME} aria-label="回到首页" title="回到首页" className={cn(buttonVariants({ variant: 'line', size: 'icon-pill' }))}><ArrowLeft /></a>;

const Waiting = () => (
  <Shell busy>
    <div className="flex items-center gap-6 md:col-span-2"><Back /><Skeleton className="h-9 w-64 rounded-none" /></div>
    <div role="status" aria-label="正在取名单" className="flex flex-col gap-3 border-t border-foreground pt-4">{Array.from({ length: 9 }, (_, i) => <Skeleton key={i} className="h-12 rounded-none" />)}</div>
    <div className="flex flex-col gap-4 border border-rule bg-card p-6 max-md:hidden"><Skeleton className="h-10 w-40 rounded-none" /><Skeleton className="h-12 rounded-full" /><Skeleton className="h-64 rounded-none" /></div>
  </Shell>
);

/** 有一列数排先后的，比没有的多一列。 */
const COLUMNS = {
  measured: '@2xl:grid-cols-[4.5rem_minmax(0,1fr)_minmax(0,1.5fr)_5.25rem_4.5rem_4.5rem]',
  plain: '@2xl:grid-cols-[4.5rem_minmax(0,1.5fr)_5.25rem_4.5rem_4.5rem]',
};

/** 上下键换一位，Tab 走到旁边的“联系这位客户”。 */
function Customers({ customers, order, selected, at, upNext, waiting, onPick }: {
  customers: Candidate[]; order: CallList['order']; selected: string | null; at: number; upNext: string | null; waiting: boolean; onPick: (id: string) => void;
}) {
  const rows = useRef<HTMLUListElement>(null);
  const columns = COLUMNS[order === null ? 'plain' : 'measured'];
  const rowOf = (i: number) => rows.current!.children[i]?.firstElementChild as HTMLElement | undefined;
  const move = (e: KeyboardEvent) => {
    const to = { ArrowDown: at < 0 ? customers.findIndex((c) => c.customer_id === upNext) : at + 1, ArrowUp: at - 1, Home: 0, End: customers.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = customers[to];
    if (next === undefined) return;
    onPick(next.customer_id);
    rowOf(to)!.focus();
  };
  // 刚打开、谈完回来，或者名单换了新的：看得见选中的这一位，键盘也从这里接着走
  useLayoutEffect(() => {
    const row = rowOf(at);
    if (row === undefined) return;
    row.scrollIntoView({ block: 'nearest' });
    if (document.activeElement === document.body) row.focus({ preventScroll: true });
  }, [customers]);
  // 每一行只在自己变了的时候重画，换一位时几百行不用都算一遍
  const picking = useRef(onPick);
  useEffect(() => { picking.current = onPick; });
  const [pickRow] = useState(() => (id: string) => picking.current(id));
  return (
    <div className="flex min-h-0 flex-col">
      {/* relative 是给只有读屏念的字定位用的，不然它们会把整页撑出滚动条 */}
      <div className="@container relative min-h-0 flex-1 md:overflow-y-auto">
        <p aria-hidden="true" className={`z-10 grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-5 border-b border-foreground bg-background px-3 pb-2 text-right text-[0.8125rem] leading-5 font-medium text-muted-foreground md:sticky md:top-0 ${columns}`}>
          <span className="text-left">客户</span>{order && <span>{order.label}</span>}{['30 天内到期', '近 30 天接通', '今天没接通', '还适合'].map((name) => <span key={name} className="@max-2xl:hidden">{name}</span>)}
        </p>
        <ul ref={rows} aria-label="还能联系的客户" onKeyDown={move} className={`transition-opacity duration-300 ${waiting ? 'opacity-60' : ''}`}>
          {customers.map((c, i) => <Row key={c.customer_id} candidate={c} order={order} columns={columns} selected={c.customer_id === selected} reachable={at < 0 ? i === 0 : i === at} onPick={pickRow} />)}
        </ul>
      </div>
    </div>
  );
}

const Figure = ({ name, zero, children }: { name: string; zero: boolean; children: ReactNode }) => (
  <span className={`@2xl:text-right ${zero ? 'text-muted-foreground @max-2xl:hidden' : ''}`}><span className="@2xl:sr-only">{name} </span>{children}</span>
);

const Row = memo(function Row({ candidate: { customer_id: id, measure, maturing, connected_calls: connected, missed_today: missed, other_campaigns: others }, order, columns, selected, reachable, onPick }: {
  candidate: Candidate; order: CallList['order']; columns: string; selected: boolean; reachable: boolean; onPick: (id: string) => void;
}) {
  return (
    <li className="border-b">
      <button type="button" aria-current={selected} tabIndex={reachable ? 0 : -1} onClick={() => onPick(id)}
        className={`grid min-h-14 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-0.5 px-3 py-2 text-left text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:ring-inset aria-[current=true]:bg-secondary scroll-mb-2 scroll-mt-12 max-md:scroll-mb-44 max-md:scroll-mt-32 ${columns}`}>
        <b className="text-base font-medium">{id}</b>
        {order && <span className="text-right"><span className="sr-only">{order.label} </span>{measure === null ? <span className="text-muted-foreground">没有</span> : `${rounded(measure)}${order.unit === null ? '' : ` ${order.unit}`}`}</span>}
        <span className="flex min-w-0 flex-wrap justify-end gap-x-3 @2xl:flex-col @2xl:items-end @max-2xl:col-span-2 @max-2xl:row-start-2 @max-2xl:justify-start">
          {maturing && <><b className="max-w-full truncate font-medium">{maturing.due_in === 0 ? '今天' : `${maturing.due_in} 天后`}<span className="sr-only">到期</span> · {rounded(maturing.amount)} 元</b><span className="max-w-full truncate text-xs text-muted-foreground @max-2xl:self-center">{maturing.name}</span></>}
        </span>
        <span className="col-span-2 flex flex-wrap gap-x-4 text-xs text-muted-foreground @2xl:contents @2xl:text-sm">
          <Figure name="近 30 天接通" zero={connected === 0}>{connected} 次</Figure>
          <Figure name="今天没接通" zero={missed === 0}>{missed > 0 ? <Badge variant="outline"><PhoneMissed data-icon="inline-start" />{missed} 次</Badge> : '0 次'}</Figure>
          <Figure name="还适合" zero={others === 0}>{others} 个活动</Figure>
        </span>
      </button>
    </li>
  );
});

/** 选中的这一位：排在哪里、为什么，适合的依据，核对了什么。窄屏上贴着底边，点一下展开。 */
function Detail({ ask, customer, place, refused, connecting, onContact }: {
  ask: () => Promise<Candidacy>; customer: string; place: string | null; refused: string | null; connecting: boolean; onContact: () => void;
}) {
  const [found, setFound] = useState<Candidacy | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  // 被拦下来以后再问一遍，看得到是哪一条
  useEffect(() => {
    let cancel = () => {};
    const timer = setTimeout(() => { cancel = fetching(ask, (answer) => { setFound(answer); setTrouble(null); }, setTrouble); }, SETTLE_MS);
    return () => { clearTimeout(timer); cancel(); };
  }, [refused]);
  const suitable = found?.conditions.filter((c) => c.layer !== 'contact') ?? [];
  const contactable = found?.conditions.filter((c) => c.layer === 'contact') ?? [];
  return (
    <section aria-label={`客户 ${customer}`} className="flex min-h-0 flex-col border border-rule bg-card text-sm max-md:sticky max-md:bottom-0 max-md:z-10 max-md:-mx-5 max-md:border-x-0 max-md:border-b-0">
      <div className="shrink-0 px-5 pt-4 pb-4 md:px-6 md:pt-6">
        <div className="flex items-baseline gap-3">
          <h2 className="font-heading text-[1.6875rem] leading-9.5">{customer}</h2>
          <span className="text-sm text-muted-foreground">{place ?? '已经不在名单里'}</span>
          <Button variant="ghost" size="icon-pill" className="ml-auto self-center md:hidden" aria-expanded={open} aria-label="为什么是这一位" onClick={() => setOpen(!open)}><ChevronUp className={`transition-transform duration-300 ease-spring ${open ? 'rotate-180' : ''}`} /></Button>
        </div>
        {place !== null && <div className={`mt-2 min-h-10 text-sm ${open ? '' : 'max-md:hidden'}`}>{found ? found.place?.reason : trouble === null && <Skeleton className="h-5 w-4/5 rounded-full" />}</div>}
        {/* 离开名单的联系不了。按钮留着，焦点不会丢，上下键接着用 */}
        <Button variant={place === null ? 'secondary' : 'brand'} size="xl" className="mt-3 w-full shadow-none hover:shadow-none aria-disabled:cursor-default" aria-disabled={connecting || place === null} onClick={() => { if (place !== null) onContact(); }}><Phone className={connecting ? 'animate-ring' : ''} />联系这位客户</Button>
        {refused !== null && <p role="alert" className="mt-3 animate-in text-sm text-destructive duration-300 fade-in">{refused}</p>}
      </div>
      <div className={`flex min-h-0 flex-col gap-6 px-5 pb-6 md:scroll-fade-y md:flex-1 md:overflow-y-auto md:px-6 ${open ? 'max-md:max-h-[50dvh] max-md:overflow-y-auto' : 'max-md:hidden'}`}>
        {trouble !== null && <p role="alert" className="text-sm text-destructive">{trouble}</p>}
        {found === null && trouble === null && <div role="status" aria-label="正在核对" className="flex flex-col gap-3"><Skeleton className="h-32 rounded-none" /><Skeleton className="h-64 rounded-none" /></div>}
        {found && <><Part title="为什么适合"><Evidence conditions={suitable} /></Part><Part title="核对了什么"><Evidence conditions={contactable}><Checks checks={found.checks} /></Evidence></Part></>}
      </div>
    </section>
  );
}
const Part = ({ title, children }: { title: string; children: ReactNode }) => <section className="animate-in duration-400 fade-in"><h3 className="mb-2 text-[0.8125rem] leading-5 font-medium text-muted-foreground">{title}</h3>{children}</section>;
