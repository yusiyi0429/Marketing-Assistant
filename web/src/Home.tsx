// 首页，签入以后先看这里：左边是今天先联系的人，约好的在前，再是钱快到期的；右边按活动看。
import { useState, type ReactNode } from 'react';
import { Phone } from 'lucide-react';
import { INQUIRY_ANSWERS, type DueAppointment, type DueSoon, type Health, type Home as Content, type Maturing, type Operator } from '../../src/api.ts';
import { Button } from '#ui/button';
import { Skeleton } from '#ui/skeleton';
import { CHOICES, lostIn, unregisteredIn, type Call, type Desk, type Entry } from './call.ts';
import { clock, dayOf, wan, weekdayOf, whenOf } from './format.ts';
import { troubleIn } from './http.ts';
import { useLatest } from './latest.ts';
import { Maturity } from './Maturity.tsx';
import { listAt } from './places.ts';

/** 先显示几位、几个，别的点开看。 */
const DUE_SOON_FIRST = 4;
const CAMPAIGNS_FIRST = 6;

/** 今天要联系的一位。约好的和钱快到期的画成一样的。 */
type Person = {
  id: string;
  age: number;
  /** 什么时候：过了 3 天，10:30，14 天后。 */
  when: string;
  /** 过期的写原来约在哪天。 */
  since: string | null;
  /** 为什么联系。 */
  about: string;
  /** 写在事由下面的。 */
  notes: string[];
  /** 放大的那一位才写的。 */
  facts: string[];
  maturing: Maturing | null;
  booked: boolean;
  entry: Entry;
};
const inDays = (days: number) => (days === 0 ? '今天' : `${days} 天后`);

function fromAppointment(due: DueAppointment): Person {
  const { customer_id: id, age, date, time, days_over: over, reason, campaign, kind, demand, maturing } = due;
  const source = [...(campaign ? [campaign.label] : []), ...(kind === 'inquiry' ? ['客户来问'] : [])];
  const cash = demand > 0 ? [`活期 ${wan(demand)}`] : [];
  return {
    id, age, maturing, about: reason, booked: true, entry: { from: 'appointment', due },
    when: over > 0 ? `过了 ${over} 天` : time ?? '今天',
    since: over > 0 ? [over < 7 ? weekdayOf(date) : dayOf(date), ...(time === null ? [] : [time])].join(' ') : null,
    notes: [...source, ...(maturing === null ? cash : [])],
    facts: [...cash, ...(maturing === null ? [] : [`${maturing.name} ${wan(maturing.amount)}，${inDays(maturing.due_in)}到期`]), ...source],
  };
}
const fromDueSoon = ({ customer_id: id, age, maturing, campaign, campaigns }: DueSoon): Person => ({
  id, age, maturing, about: `${maturing.name}到期，能谈 ${campaigns} 个活动`, booked: false, entry: { from: 'list', campaign },
  when: inDays(maturing.due_in), since: null, notes: [], facts: [wan(maturing.amount)],
});

export function Home({ operator, state, desk }: { operator: Operator; state: Health | null | undefined; desk: Desk }) {
  const { answer: home, trouble, waiting, again } = useLatest<Content>(`/api/operators/${operator.id}/home`);
  const problem = trouble ?? (state === undefined ? null : troubleOf(state));
  const count = home && home.appointments.length + home.due_soon.customers.length;
  return (
    <main aria-busy={waiting} className="mx-auto flex w-full max-w-[96rem] flex-1 flex-col gap-5 px-[clamp(1.25rem,3.4vw,3rem)] pb-8">
      {problem !== null && <p role="alert" className="text-sm text-destructive">{problem}</p>}
      <div className="flex min-h-17 flex-wrap items-baseline gap-x-6 gap-y-1 pt-3">
        {home && <>
          <h1 className="flex-[1_1_26rem] animate-in font-heading text-[clamp(1.875rem,7.6vw,2.5rem)] leading-[1.4] tracking-[-0.01em] duration-500 fade-in">{count === 0 ? '今天没有要先联系的客户' : `今天先联系 ${count} 位`}</h1>
          <p className="text-[0.9375rem] leading-6 text-muted-foreground">{whenOf({ date: home.as_of })}</p>
        </>}
      </div>
      <div className="flex flex-wrap items-start gap-x-18 gap-y-12">
        <div className="flex max-w-full min-w-0 flex-[999_1_45rem] flex-col gap-5.5">
          {home ? <People home={home} desk={desk} onRefused={again} /> : trouble === null && <Rows count={6} />}
          {desk.talked.length > 0 && <Talked talked={desk.talked} onOpen={desk.open} />}
        </div>
        <section aria-label="活动" className="min-w-0 flex-[1_1_18.5rem]">
          {home ? <Campaigns campaigns={home.campaigns} /> : trouble === null && <Rows count={6} />}
        </section>
      </div>
    </main>
  );
}

const Rows = ({ count }: { count: number }) => <div role="status" aria-label="正在取" className="flex flex-col gap-3 pt-7">{Array.from({ length: count }, (_, i) => <Skeleton key={i} className="h-11 rounded-none" />)}</div>;
const More = ({ open, label, onToggle }: { open: boolean; label: string; onToggle: () => void }) => <Button variant="line" size="pill" className="mt-3.5 font-normal" aria-expanded={open} onClick={onToggle}>{open ? '收起' : label}</Button>;

/** 点哪一位就和哪一位谈。谈不了的，原因写在这一位下面；已经不在里面的，写在最上面。 */
function People({ home: { appointments, due_soon: { total, customers } }, desk: { connecting, start }, onRefused }: { home: Content; desk: Desk; onRefused: () => void }) {
  const [refused, setRefused] = useState<{ id: string; reason: string } | null>(null);
  const [all, setAll] = useState(false);
  const contact = async ({ id, entry }: Person) => {
    setRefused(null);
    const reason = await start(id, entry);
    if (reason === null) return;
    setRefused({ id, reason });
    onRefused();
  };
  const booked = appointments.map(fromAppointment);
  const soon = customers.map(fromDueSoon);
  const first = booked[0] ?? soon[0];
  const rest = booked.length > 0 ? soon : soon.slice(1);
  const actions = (person: Person) => ({ person, ringing: connecting === person.id, refused: refused?.id === person.id ? refused.reason : null, onContact: () => void contact(person) });
  const gone = refused !== null && [...booked, ...soon].every((p) => p.id !== refused.id);
  return (
    <>
      {gone && <p role="alert" className="text-sm text-destructive">{refused.id}：{refused.reason}</p>}
      {booked.length > 0 && (
        <section aria-label="约好的客户" className="@container">
          <h2 className="pb-2 text-[0.8125rem] leading-5 font-medium text-muted-foreground">约好的 {booked.length} 位</h2>
          <First {...actions(first!)} />
          {booked.length > 1 && <ul>{booked.slice(1).map((p) => <Row key={p.id} {...actions(p)} />)}</ul>}
        </section>
      )}
      {soon.length > 0 && (
        <section aria-label="没约过的客户" className="@container">
          <div className="flex items-baseline gap-6 pb-2 text-[0.8125rem] leading-5 text-muted-foreground">
            <h2 className="flex-1 font-medium">没约过，钱快到期的 {total} 位{total > soon.length && `，先联系 ${soon.length} 位`}</h2>
            {rest.length > 0 && <p aria-hidden="true" className="hidden w-49 gap-3.5 @min-[52rem]:mr-17 @min-[52rem]:flex"><span className="flex flex-1 justify-between"><span>今天</span><span>30 天</span></span><span className="w-13 text-right">到期</span></p>}
          </div>
          {booked.length === 0 && <First {...actions(first!)} />}
          {rest.length > 0 && <ul className={`border-b ${booked.length > 0 ? 'border-t border-t-foreground' : ''}`}>{rest.slice(0, all ? undefined : DUE_SOON_FIRST).map((p) => <Row key={p.id} {...actions(p)} />)}</ul>}
          {rest.length > DUE_SOON_FIRST && <More open={all} label={`另外 ${rest.length - DUE_SOON_FIRST} 位`} onToggle={() => setAll(!all)} />}
        </section>
      )}
    </>
  );
}

type Actions = { person: Person; ringing: boolean; refused: string | null; onContact: () => void };
const Refusal = ({ children }: { children: string }) => <p role="alert" className="col-span-full basis-full text-sm text-destructive">{children}</p>;

/** 现在就该联系的这一位。 */
const First = ({ person: { id, age, when, since, about, facts }, ringing, refused, onContact }: Actions) => (
  <div className="flex flex-wrap items-center gap-x-6 gap-y-4 border-t border-foreground pt-6 pb-6.5">
    <p className="w-21 text-[0.9375rem] leading-6 font-medium">{when}{since !== null && <span className="block text-[0.8125rem] leading-5 font-normal text-muted-foreground">{since}</span>}</p>
    <div className="flex min-w-0 flex-[1_1_20rem] flex-col gap-1.5">
      <h3 className="font-heading text-[1.6875rem] leading-9.5 tracking-[-0.005em] text-balance">{about}</h3>
      <p className="flex flex-wrap gap-x-3.5 text-sm leading-5.5 text-muted-foreground"><b className="font-medium text-foreground">{id}</b>{[`${age} 岁`, ...facts].map((fact) => <span key={fact}>{fact}</span>)}</p>
    </div>
    <Button variant="brand" aria-label={`联系 ${id}`} className="h-14 gap-2.5 rounded-full border-0 px-7.5 text-[1.0625rem] shadow-none hover:shadow-none" onClick={onContact}><Phone strokeWidth={1.6} className={`size-4.5 ${ringing ? 'animate-ring' : ''}`} />联系</Button>
    {refused !== null && <Refusal>{refused}</Refusal>}
  </div>
);

/** 一行一位。窄的地方时间在左、按钮在右，别的在中间从上往下排。 */
const Row = ({ person: { id, age, when, since, about, notes, maturing, booked }, ringing, refused, onContact }: Actions) => (
  <li className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-t py-2 @min-[52rem]:flex @min-[52rem]:flex-wrap @min-[52rem]:gap-x-6 @min-[52rem]:gap-y-2">
    <p className={`self-start pt-2.5 text-[0.9375rem] leading-6 @min-[52rem]:w-21 @min-[52rem]:self-center @min-[52rem]:pt-0 ${booked ? 'font-medium' : ''}`}>{when}{since !== null && <span className="block text-[0.8125rem] leading-5 font-normal text-muted-foreground">{since}</span>}</p>
    <p className="min-w-0 leading-6 @min-[52rem]:flex-[1_1_16.25rem]">{about}{notes.length > 0 && <span className="flex flex-wrap gap-x-3.5 text-[0.8125rem] leading-5 text-muted-foreground">{notes.map((note) => <span key={note}>{note}</span>)}</span>}</p>
    <p className="col-start-2 text-sm leading-5.5 @min-[52rem]:w-33"><b className="font-medium">{id}</b><span className="ml-3.5 text-muted-foreground">{age} 岁</span></p>
    <p className="col-start-2 flex items-center gap-3.5 @min-[52rem]:w-49">{maturing && <><Maturity maturing={maturing} /><span aria-hidden="true" className="flex w-13 justify-end text-sm leading-5.5 whitespace-nowrap">{wan(maturing.amount)}</span></>}</p>
    <Button variant="line" size="icon-pill" className="col-start-3 row-span-3 row-start-1" aria-label={`联系 ${id}`} onClick={onContact}><Phone strokeWidth={1.6} className={ringing ? 'animate-ring' : ''} /></Button>
    {refused !== null && <Refusal>{refused}</Refusal>}
  </li>
);

const HEAD = 'border-b border-foreground pb-2 text-[0.8125rem] leading-5 font-medium text-muted-foreground';
/** 点开一个活动，看名下还能联系的客户。快截止的在前。 */
function Campaigns({ campaigns }: { campaigns: Content['campaigns'] }) {
  const [all, setAll] = useState(false);
  if (campaigns.length === 0) return <><h2 className={HEAD}>按活动看</h2><p className="py-3 text-[0.9375rem] text-muted-foreground">手上没有活动</p></>;
  return (
    <>
      <table className="w-full border-separate border-spacing-0">
        <thead><tr><th scope="col" className={`text-left ${HEAD}`}>按活动看</th><th scope="col" className={`w-1/5 text-right ${HEAD}`}>还剩</th><th scope="col" className={`w-[22%] text-right ${HEAD}`}>能联系</th></tr></thead>
        <tbody className="*:*:border-b *:*:transition-colors *:hover:*:bg-muted/60">
          {campaigns.slice(0, all ? undefined : CAMPAIGNS_FIRST).map(({ campaign, label, days_left: days, contactable }) => (
            <tr key={campaign} className="relative">
              <th scope="row" className="text-left font-normal"><a href={listAt(campaign)} className="flex min-h-11.5 items-center text-[0.9375rem] leading-6 outline-none after:absolute after:inset-0 focus-visible:after:ring-3 focus-visible:after:ring-ring/40">{label}</a></th>
              <td className={`text-right text-[0.8125rem] leading-5 ${days <= 7 ? 'font-medium' : 'text-muted-foreground'}`}>{days === 0 ? '今天' : `${days} 天`}</td>
              <td className={`text-right text-[0.9375rem] leading-6 ${contactable === 0 ? 'text-muted-foreground' : ''}`}>{contactable} 位</td>
            </tr>
          ))}
        </tbody>
      </table>
      {campaigns.length > CAMPAIGNS_FIRST && <More open={all} label={`另外 ${campaigns.length - CAMPAIGNS_FIRST} 个`} onToggle={() => setAll(!all)} />}
    </>
  );
}

const timeOf = (at: number) => new Date(performance.timeOrigin + at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });

/** 打开页面以来谈过的。点开能看，能改答复，也能补上没有存下来的。 */
const Talked = ({ talked, onOpen }: { talked: Call[]; onOpen: (no: number) => void }) => (
  <section aria-label="谈过的客户">
    <h2 className="border-b border-foreground pb-2 text-[0.8125rem] leading-5 font-medium text-muted-foreground">谈过的 {talked.length} 位</h2>
    <ul>
      {talked.map((call) => (
        <li key={call.no} className="border-b">
          <button type="button" onClick={() => onOpen(call.no)} className="flex min-h-15 w-full flex-wrap items-center gap-x-6 gap-y-1 py-2 text-left text-sm leading-5.5 outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/40">
            <span className="w-21 text-[0.9375rem] leading-6">{timeOf(call.until!)}</span>
            <span className="w-33"><b className="font-medium">{call.customerId}</b><span className="ml-3.5 text-muted-foreground">{call.since !== null && clock(Math.floor((call.until! - call.since) / 1000))}</span></span>
            <span className="flex min-w-0 flex-[1_1_16.25rem] flex-wrap gap-x-4">{resultsOf(call).map(({ text, lost }) => <span key={text} className={lost ? 'font-medium text-destructive' : ''}>{text}</span>)}</span>
          </button>
        </li>
      ))}
    </ul>
  </section>
);

/** 这一次记下了什么，什么没有记下。没有记下的在前。 */
function resultsOf(call: Call): { text: string; lost: boolean }[] {
  const { customer, booked, inquiries, offered, answers, search } = call;
  // 客户来问的，活动的答复没有记下的也在 unregisteredIn 里
  const lost = [...unregisteredIn(call).map(({ what }) => `${what}没有登记`), ...(search !== null ? [] : offered.flatMap(({ campaign, label }) => {
    const unsaved = lostIn(call, campaign);
    return unsaved ? [`${label} ${unsaved.answer}没有记下`] : [];
  }))];
  const kept = [
    ...(customer.opted_out ? ['谢绝营销'] : []),
    ...(booked && booked.campaign === undefined ? [`约了 ${whenOf(booked)}`] : []),
    ...Object.entries(inquiries).flatMap(([product, answer]) => (answer === undefined || answer === 'callback' ? [] : [`${product} ${INQUIRY_ANSWERS[answer]}`])), // 约时间的，约在哪天已经写了
    ...offered.flatMap(({ campaign, label }) => {
      const answer = answers[campaign];
      return answer === undefined || lostIn(call, campaign) !== null ? [] : [`${label} ${CHOICES[answer.outcome]}`];
    }),
  ];
  return [...lost.map((text) => ({ text, lost: true })), ...kept.map((text) => ({ text, lost: false }))];
}

/** 谈不了的原因，和怎么办。没有问题是空的。 */
const troubleOf = (state: Health | null): string | null =>
  troubleIn(state) ?? (state!.can_submit ? null : '这个发布里没有动作，记不下结果，先执行 pnpm release:create');
