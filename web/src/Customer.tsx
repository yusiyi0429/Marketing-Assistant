// 左边：这位客户的资料。都是折算后的值，不带出生日期和账号。
import { useState, type FormEvent } from 'react';
import { BellOff, CalendarClock, MessageSquareText, Phone, PhoneMissed, Smartphone } from 'lucide-react';
import type { Customer } from '../../src/api.ts';
import { Badge } from '#ui/badge';
import { Button } from '#ui/button';
import { Card, CardContent } from '#ui/card';
import { InputGroup, InputGroupAddon, InputGroupInput } from '#ui/input-group';
import { Popover, PopoverContent, PopoverTrigger } from '#ui/popover';
import { Book } from './Booking.tsx';
import type { Call, Desk } from './call.ts';
import { monthOf, whenOf, yuan } from './format.ts';

const CHANNELS = { phone: ['电话', Phone], sms: ['短信', MessageSquareText], app: ['手机银行推送', Smartphone] } as const;
const dueText = (days: number) => (days > 0 ? `${days} 天后到期` : days === 0 ? '今天到期' : `已到期 ${-days} 天`);

/** 等级和测评过了多久，过期的看得出来。 */
function Assessed({ customer: { risk_level: level, assessed_days_ago: ago, assessment_expired: expired } }: { customer: Customer }) {
  if (level === null) return <Badge className="bg-card text-foreground">风险未评估</Badge>;
  return <Badge className={`bg-card ${expired ? 'text-destructive' : 'text-foreground'}`}>风险 {level} 级{expired ? '，测评过期' : ago === null ? '' : `，${ago} 天前测评`}</Badge>;
}

export const CustomerPanel = ({ call: { customer, customer: { age, open_years: years, open_days: days, opted_out: optedOut, holdings, assets, contacts }, booked, cards }, desk }: { call: Call; desk: Desk }) => (
  <aside aria-label="客户资料" className="no-scrollbar flex flex-col gap-5 *:shrink-0 md:max-h-[46dvh] md:scroll-fade-b md:overflow-y-auto xl:col-start-1 xl:max-h-none xl:min-h-0">
    <div className="px-1 pt-1">
      <p className="font-heading text-3xl font-semibold">{age} 岁</p>
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <Assessed customer={customer} />
        <Badge className="bg-card text-foreground">开户 {years > 0 ? `${years} 年` : `${days} 天`}</Badge>
        {optedOut ? <Badge className="bg-card text-destructive"><BellOff data-icon="inline-start" />谢绝营销</Badge> : <OptOut onSubmit={desk.optOut} />}
        {/* 改约的还是谈原来那个活动：一位客户只有一个下次联系 */}
        <Book key={booked?.date} label="约下次联系" align="start" asOf={cards.as_of} initial={booked ?? {}} onBook={(booking) => desk.book(booking, booked?.campaign)}
          trigger={<Button variant="outline" size="xs" className="bg-card"><CalendarClock data-icon="inline-start" />{booked ? `${whenOf(booked)} 再联系` : '约下次联系'}</Button>} />
      </div>
    </div>
    {holdings.length > 0 && (
      <Card size="sm" className="gap-0 rounded-3xl py-1.5 shadow-sm">
        <ul className="divide-y divide-border/70">
          {holdings.map(({ name, amount, due_in: due }, i) => (
            <li key={i} className="grid grid-cols-[1fr_auto] gap-x-3 px-4 py-2.5">
              <span>{name}</span>{amount !== null && <b className="font-medium">{yuan(amount)}</b>}
              {due !== null && <small className={`text-xs ${due <= 30 ? 'font-medium text-foreground' : 'text-muted-foreground'}`}>{dueText(due)}</small>}
            </li>
          ))}
        </ul>
      </Card>
    )}
    {assets.length > 0 && <Assets assets={assets} />}
    {contacts.length > 0 && (
      <ul aria-label="近 90 天的联系" className="flex flex-wrap gap-1.5 px-1">
        {contacts.map(({ channel, connected, days_ago: ago }, i) => {
          const [name, Icon] = CHANNELS[channel];
          const when = ago === 0 ? '今天' : `${ago} 天前`;
          return <li key={i}>{connected ? <Badge variant="outline"><Icon aria-label={name} data-icon="inline-start" />{when}</Badge>
            : <Badge variant="outline" className="border-dashed text-muted-foreground"><PhoneMissed aria-label={name} data-icon="inline-start" />{when}没接通</Badge>}</li>;
        })}
      </ul>
    )}
  </aside>
);

/** 登记谢绝营销，要写下客户原话。 */
function OptOut({ onSubmit }: { onSubmit: (quote: string) => Promise<string | null> }) {
  const [quote, setQuote] = useState('');
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || quote.trim() === '') return;
    setSaving(true);
    setProblem(await onSubmit(quote));
    setSaving(false);
  };
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="outline" size="xs" className="bg-card" />}><BellOff data-icon="inline-start" />登记谢绝营销</PopoverTrigger>
      <PopoverContent align="start" sideOffset={8} aria-label="登记谢绝营销" className="w-96 max-w-[calc(100vw-2rem)] gap-0 rounded-[2rem] p-2 shadow-xl">
        <form onSubmit={(e) => void submit(e)}>
          <InputGroup className="h-12 rounded-full bg-transparent">
            <InputGroupInput id="quote" className="h-full text-base md:text-base" value={quote} onChange={(e) => setQuote(e.target.value)}
              aria-label="客户原话" placeholder="客户原话" maxLength={500} required autoComplete="off" aria-invalid={problem !== null} aria-describedby="not-registered" />
            <InputGroupAddon align="inline-end" className="pr-1.5"><Button type="submit" aria-disabled={saving}>登记</Button></InputGroupAddon>
          </InputGroup>
          {problem !== null && <p id="not-registered" role="alert" className="px-3 pt-2 pb-1.5 text-destructive">{problem}</p>}
        </form>
      </PopoverContent>
    </Popover>
  );
}

/** 近半年每月一根柱子。上面写着的是最近一个月，指着哪根就换成哪个月。 */
function Assets({ assets }: { assets: Customer['assets'] }) {
  const [pointed, setPointed] = useState<number | null>(null);
  const at = pointed ?? assets.length - 1;
  const top = Math.max(...assets.map((a) => a.average));
  return (
    <Card size="sm" className="rounded-3xl shadow-sm">
      <CardContent>
        <p className="text-xs text-muted-foreground">{monthOf(assets[at]!.month)}日均资产</p>
        <p className="font-heading text-xl font-semibold" aria-hidden="true">{yuan(assets[at]!.average)}</p>
        <ol className="mt-4 flex gap-1.5" onPointerLeave={() => setPointed(null)}>
          {assets.map(({ month, average }, i) => (
            <li key={month} className="max-w-10 flex-1 text-center" onPointerEnter={() => setPointed(i)}>
              <span className="flex h-16 items-end"><i className={`w-full rounded-lg transition-colors duration-300 ${i === at ? 'bg-primary' : 'bg-muted'}`} style={{ height: `max(${(100 * average) / top}%, 6px)` }} /></span>
              <small className="mt-1.5 block text-[0.6875rem] text-muted-foreground">{Number(month.slice(5))}<span className="sr-only"> 月，{yuan(average)}</span></small>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
