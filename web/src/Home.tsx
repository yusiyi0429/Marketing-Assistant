// 首页，签入以后先看这里：左边是约好今天联系的人，右边是手上的活动。
import { useState, type ReactNode } from 'react';
import { BellOff, CalendarCheck, CalendarClock, ChevronRight, Megaphone, Phone } from 'lucide-react';
import { INQUIRY_ANSWERS, OUTCOMES, type DueAppointment, type Health, type Home as Content, type Operator } from '../../src/api.ts';
import { Badge } from '#ui/badge';
import { Card } from '#ui/card';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '#ui/empty';
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '#ui/item';
import { Skeleton } from '#ui/skeleton';
import { ANSWER_ICONS } from './Answers.tsx';
import { lostIn, unregisteredIn, type Call, type Desk } from './call.ts';
import { clock, dayOf, rounded, weekdayOf, whenOf } from './format.ts';
import { troubleIn } from './http.ts';
import { useLatest } from './latest.ts';
import { listAt } from './places.ts';

export function Home({ operator, state, desk }: { operator: Operator; state: Health | null | undefined; desk: Desk }) {
  const { answer: home, trouble, waiting, again } = useLatest<Content>(`/api/operators/${operator.id}/home`);
  const problem = trouble ?? (state === undefined ? null : troubleOf(state));
  return (
    <main aria-busy={waiting} className="mx-auto w-full max-w-[80rem] flex-1 px-4 pt-4 pb-12 md:px-6 md:pt-8">
      {problem !== null && <p role="alert" className="mb-6 text-sm text-destructive">{problem}</p>}
      <h1 className="mb-6 min-h-10 font-heading text-3xl font-semibold md:mb-8 md:text-4xl">{home && <span className="animate-in duration-500 fade-in">{dayOf(home.as_of)}<span className="ml-3 text-muted-foreground">{weekdayOf(home.as_of)}</span></span>}</h1>
      <div className="grid items-start gap-x-7 gap-y-9 md:grid-cols-[21rem_minmax(0,1fr)] xl:grid-cols-[25rem_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-9">
          <Section title="约好今天联系">
            {home ? <Appointments appointments={home.appointments} desk={desk} onRefused={again} /> : trouble === null && <Rows count={3} />}
          </Section>
          {desk.talked.length > 0 && <Section title="谈过的"><Talked talked={desk.talked} onOpen={desk.open} /></Section>}
        </div>
        <Section title="手上的活动">
          {home ? <Campaigns campaigns={home.campaigns} /> : trouble === null && <Rows count={8} />}
        </Section>
      </div>
    </main>
  );
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section aria-label={title} className="min-w-0"><h2 className="mb-3 px-5 text-sm font-medium text-muted-foreground">{title}</h2>{children}</section>
);
const Rows = ({ count }: { count: number }) => (
  <Card role="status" aria-label="正在取" className="gap-3 p-5">{Array.from({ length: count }, (_, i) => <Skeleton key={i} className="h-11 rounded-3xl" />)}</Card>
);
const Nothing = ({ icon: Icon, children }: { icon: typeof Phone; children: string }) => (
  <Card className="py-4"><Empty className="py-10"><EmptyHeader><EmptyMedia variant="icon" className="size-14 rounded-full [&_svg]:size-6"><Icon /></EmptyMedia><EmptyTitle className="text-base text-muted-foreground">{children}</EmptyTitle></EmptyHeader></Empty></Card>
);

/** 过期的写过了几天和原来约的日子，今天的写几点。 */
const When = ({ due: { days_over: over, date, time } }: { due: DueAppointment }) => (over > 0
  ? <><b className="font-medium text-destructive">过了 {over} 天</b><span className="text-muted-foreground">{whenOf({ date, time })}</span></>
  : <b className="font-medium">{time ?? '今天'}</b>);

/** 点哪一位就和哪一位谈。谈不了的，原因写在这一位下面；已经不在里面的，写在最上面。 */
function Appointments({ appointments, desk: { connecting, start }, onRefused }: { appointments: DueAppointment[]; desk: Desk; onRefused: () => void }) {
  const [refused, setRefused] = useState<{ customer: string; reason: string } | null>(null);
  const contact = async (due: DueAppointment) => {
    setRefused(null);
    const reason = await start(due.customer_id, { from: 'appointment', due });
    if (reason === null) return;
    setRefused({ customer: due.customer_id, reason });
    onRefused();
  };
  const gone = refused !== null && appointments.every((a) => a.customer_id !== refused.customer);
  return (
    <>
      {gone && <p role="alert" className="mb-3 rounded-3xl bg-card px-5 py-3 text-sm text-destructive shadow-sm">{refused.customer}：{refused.reason}</p>}
      {appointments.length === 0 ? <Nothing icon={CalendarCheck}>今天没有约好的客户</Nothing> : (
        <Card className="gap-0 py-2">
          <ul>
            {appointments.map((due, i) => (
              <li key={due.customer_id}>
                <Item render={<button type="button" />} onClick={() => void contact(due)} aria-label={`联系 ${due.customer_id}`} aria-describedby={`due-${due.customer_id}`} className="group/due flex-nowrap items-start rounded-3xl px-5 text-left hover:bg-muted/60">
                  <ItemMedia className={`size-10 rounded-full transition-colors ${i === 0 ? 'bg-brand text-brand-foreground shadow-md shadow-brand/30' : 'bg-muted group-hover/due:bg-primary group-hover/due:text-primary-foreground'}`}><Phone className={`size-4.5 ${connecting === due.customer_id ? 'animate-ring' : ''}`} /></ItemMedia>
                  <ItemContent id={`due-${due.customer_id}`} className="min-w-0 gap-1.5">
                    <span className="flex flex-wrap items-baseline gap-x-3"><ItemTitle className="text-base">{due.customer_id}</ItemTitle><span className="ml-auto flex items-baseline gap-2 text-xs"><When due={due} /></span></span>
                    <ItemDescription className="text-foreground">{due.reason}</ItemDescription>
                    {(due.campaign || due.kind === 'inquiry') && <span className="flex flex-wrap gap-1.5">{due.campaign && <Badge variant="secondary">{due.campaign.label}</Badge>}{due.kind === 'inquiry' && <Badge variant="outline">客户来问</Badge>}</span>}
                  </ItemContent>
                </Item>
                {refused?.customer === due.customer_id && <p role="alert" className="px-5 pb-3 pl-19 text-sm text-destructive">{refused.reason}</p>}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

const COLUMNS = '@2xl:grid-cols-[minmax(0,1fr)_6.5rem_6rem_5rem_6rem_1rem]';
/** 宽的地方一列一个数，列名写在最上面；窄的地方数挨着自己的名字，排在活动名下面。 */
const Figure = ({ name, className = '', children }: { name: string; className?: string; children: ReactNode }) => (
  <span className={`@2xl:text-right ${className}`}><span className="@2xl:sr-only">{name} </span>{children}</span>
);

/** 点开一个活动，看名下还能联系的客户。快截止的在前。 */
const Campaigns = ({ campaigns }: { campaigns: Content['campaigns'] }) => (campaigns.length === 0 ? <Nothing icon={Megaphone}>手上没有活动</Nothing> : (
  <Card className="@container gap-0 py-2">
    <p aria-hidden="true" className={`hidden gap-x-4 px-5 pt-2 pb-1.5 text-right text-xs text-muted-foreground @2xl:grid ${COLUMNS}`}><span className="col-start-2">还剩</span><span>剩余名额</span><span>已联系</span><span>还能联系</span></p>
    <ul>
      {campaigns.map(({ campaign, label, days_left: days, quota_left: quota, contacted, contactable }) => (
        <li key={campaign}>
          <a href={listAt(campaign)} className={`group/campaign grid min-h-14 grid-cols-[minmax(0,1fr)_auto_1rem] items-center gap-x-4 rounded-3xl px-5 py-2.5 text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/40 ${COLUMNS}`}>
            <b className="truncate text-base font-medium">{label}</b>
            <span className="col-span-full row-start-2 flex flex-wrap gap-x-4 text-muted-foreground @2xl:contents">
              <Figure name="还剩" className={days <= 7 ? 'font-medium text-foreground' : 'text-muted-foreground'}>{days === 0 ? '今天' : `${days} 天`}</Figure>
              <Figure name="剩余名额" className="text-muted-foreground">{quota === null ? '不限' : rounded(quota)}</Figure>
              <Figure name="已联系" className="text-muted-foreground">{contacted}</Figure>
            </span>
            <span className={`text-right font-heading text-xl font-semibold @max-2xl:col-start-2 @max-2xl:row-start-1 ${contactable === 0 ? 'text-muted-foreground' : ''}`}><span className="sr-only">还能联系 </span>{contactable}<span className="sr-only"> 位</span></span>
            <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground transition-transform duration-300 ease-spring group-hover/campaign:translate-x-1" />
          </a>
        </li>
      ))}
    </ul>
  </Card>
));

const timeOf = (at: number) => new Date(performance.timeOrigin + at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });

/** 打开页面以来谈过的。点开能看，能改答复，也能补上没有存下来的。 */
const Talked = ({ talked, onOpen }: { talked: Call[]; onOpen: (no: number) => void }) => (
  <Card className="gap-0 py-2">
    {talked.map((call) => (
      <Item key={call.no} render={<button type="button" />} onClick={() => onOpen(call.no)} className="items-start rounded-3xl px-5 text-left hover:bg-muted/60">
        <ItemContent className="flex-none"><ItemTitle className="text-base">{call.customerId}</ItemTitle><ItemDescription>{timeOf(call.until!)} · {clock(Math.floor((call.until! - call.since) / 1000))}</ItemDescription></ItemContent>
        <span className="ml-auto flex max-w-[60%] flex-wrap justify-end gap-1.5"><Results call={call} /></span>
      </Item>
    ))}
  </Card>
);

/** 这一次记下了什么，什么没有记下。 */
const Results = ({ call }: { call: Call }) => (
  <>
    {unregisteredIn(call).map(({ key, what }) => <Badge key={key} variant="destructive">{what}没有登记</Badge>)}
    {call.customer.opted_out && <Badge variant="secondary"><BellOff data-icon="inline-start" />谢绝营销</Badge>}
    {call.booked && call.booked.campaign === undefined && <Badge variant="secondary"><CalendarClock data-icon="inline-start" />约了 {whenOf(call.booked)}</Badge>}
    {Object.entries(call.inquiries).map(([product, answer]) => {
      if (answer === undefined || answer === 'callback') return null; // 约时间的，约在哪天已经写了
      const Icon = ANSWER_ICONS[answer];
      return <Badge key={product} variant="secondary"><Icon data-icon="inline-start" />{product} {INQUIRY_ANSWERS[answer]}</Badge>;
    })}
    {call.offered.map(({ campaign, label }) => {
      const lost = call.search === null ? lostIn(call, campaign) : null; // 客户来问的，没有记下的都写在前面了
      if (lost) return <Badge key={campaign} variant="destructive">{label} {lost.answer}没有记下</Badge>;
      const answer = call.answers[campaign];
      if (answer === undefined) return null;
      const Icon = ANSWER_ICONS[answer.outcome];
      return <Badge key={campaign} variant="secondary"><Icon data-icon="inline-start" />{label} {OUTCOMES[answer.outcome]}</Badge>;
    })}
  </>
);

/** 谈不了的原因，和怎么办。没有问题是空的。 */
const troubleOf = (state: Health | null): string | null =>
  troubleIn(state) ?? (state!.can_submit ? null : '这个发布里没有动作，记不下结果，先执行 pnpm release:create');
