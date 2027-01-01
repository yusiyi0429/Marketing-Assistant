// 左边：这位客户的资料。都是折算后的值，不带出生日期和账号。客户来问时放在点开的那一块里。
import { useState, type FormEvent } from 'react';
import { BellOff, CalendarClock } from 'lucide-react';
import type { Customer } from '../../src/api.ts';
import { addDays } from '../../src/dates.ts';
import { Button } from '#ui/button';
import { InputGroup, InputGroupAddon, InputGroupInput } from '#ui/input-group';
import { Popover, PopoverContent, PopoverTrigger } from '#ui/popover';
import { Book } from './Booking.tsx';
import { phaseOf, type Call, type Desk } from './call.ts';
import { monthOf, wan, whenOf } from './format.ts';

export const dueText = (days: number) => (days > 0 ? `${days} 天后到期` : days === 0 ? '今天到期' : `已到期 ${-days} 天`);

/** 等级，哪个月测评的，能不能谈理财和基金。 */
function riskText({ age, risk_level: level, assessed_days_ago: ago, assessment_expired: expired }: Customer, asOf: string): string {
  if (age < 18) return '未满 18 周岁，只能谈存款';
  if (level === null) return '没做过风险测评，理财和基金不能谈';
  if (ago === null) return `风险 ${level} 级，查不到哪天测评，理财和基金不能谈`;
  if (expired) return `风险 ${level} 级，${ago} 天前测评，过期了，理财和基金不能谈`;
  const day = addDays(asOf, -ago);
  return `风险 ${level} 级，${day.slice(0, 4) === asOf.slice(0, 4) ? '今年' : '去年'} ${monthOf(day.slice(0, 7))}测评`;
}

const CHANNELS = { phone: '通过电话', sms: '发过短信', app: '推送过' } as const;
/** 每一种只说最近的一次。 */
function contactText(contacts: Customer['contacts']): string {
  const last = new Map(contacts.toReversed().map(({ channel, connected, days_ago: ago }) => [connected ? CHANNELS[channel] : '没打通', ago]));
  if (last.size === 0) return '近 90 天没有联系过';
  return [...last].sort(([, a], [, b]) => a - b).map(([what, ago]) => `${ago === 0 ? '今天' : `${ago} 天前`}${what}`).join('，');
}

export function CustomerPanel({ call, desk }: { call: Call; desk: Desk }) {
  const { customer, customer: { age, open_years: years, open_days: days, opted_out: optedOut, holdings, assets, contacts }, booked, cards } = call;
  return (
    <aside aria-label="客户资料" className="flex min-w-0 flex-col gap-6">
      <div className="border-t border-foreground pt-3">
        <p className="font-heading text-[1.375rem] leading-8">{age} 岁，开户 {years > 0 ? `${years} 年` : `${days} 天`}</p>
        <p className="mt-2 text-sm leading-5.5">{riskText(customer, cards.as_of)}</p>
        {optedOut && <p className="flex items-center gap-1.5 text-sm leading-5.5 text-destructive"><BellOff className="size-3.5" />谢绝营销</p>}
      </div>
      {holdings.length > 0 && (
        <ul aria-label="持有" className="border-b">
          {holdings.map(({ name, amount, due_in: due }, i) => (
            <li key={i} className="flex items-start justify-between gap-3 border-t py-2.25 text-[0.9375rem] leading-6">
              <span>{name}{due !== null && <span className="block text-[0.8125rem] leading-5 text-muted-foreground">{dueText(due)}</span>}</span>
              {amount !== null && <b className="shrink-0 font-medium">{wan(amount)}</b>}
            </li>
          ))}
        </ul>
      )}
      {assets.length > 0 && <Assets assets={assets} />}
      <p className="text-sm leading-5.5 text-muted-foreground">{contactText(contacts)}</p>
      {/* 还没有接通，客户什么都还没有说 */}
      {phaseOf(call) !== 'ready' && (
        <div className="flex flex-wrap gap-2">
          {/* 改约的还是谈原来那个活动：一位客户只有一个下次联系 */}
          <Book key={booked?.date} label="约下次联系" align="start" asOf={cards.as_of} initial={booked ?? {}} onBook={(booking) => desk.book(booking, booked?.campaign)}
            trigger={<Button variant="line" size="pill" className="px-4 text-sm font-normal"><CalendarClock data-icon="inline-start" />{booked ? `${whenOf(booked)} 再联系` : '约下次联系'}</Button>} />
          {!optedOut && (
            <Popover>
              <PopoverTrigger render={<Button variant="line" size="pill" className="px-4 text-sm font-normal" />}><BellOff data-icon="inline-start" />登记谢绝营销</PopoverTrigger>
              <PopoverContent align="start" sideOffset={8} aria-label="登记谢绝营销" className="w-96 max-w-[calc(100vw-2rem)] rounded-none border border-rule p-3 shadow-none ring-0"><QuoteForm onSubmit={desk.optOut} /></PopoverContent>
            </Popover>
          )}
        </div>
      )}
    </aside>
  );
}

/** 登记谢绝营销，要写下客户原话。 */
export function QuoteForm({ onSubmit }: { onSubmit: (quote: string) => Promise<string | null> }) {
  const [quote, setQuote] = useState('');
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || quote.trim() === '') return;
    setSaving(true);
    setProblem(await onSubmit(quote.trim()));
    setSaving(false);
  };
  return (
    <form onSubmit={(e) => void submit(e)}>
      <InputGroup className="h-13 rounded-full border-rule bg-card dark:bg-card">
        <InputGroupInput className="h-full pl-5 text-base md:text-base" value={quote} onChange={(e) => setQuote(e.target.value)} autoFocus
          aria-label="客户原话" placeholder="客户原话" maxLength={500} required autoComplete="off" aria-invalid={problem !== null} aria-describedby="not-registered" />
        <InputGroupAddon align="inline-end" className="py-0 pr-1"><Button type="submit" size="pill" aria-disabled={saving}>登记</Button></InputGroupAddon>
      </InputGroup>
      {problem !== null && <p id="not-registered" role="alert" className="px-5 pt-2 text-sm text-destructive">{problem}</p>}
    </form>
  );
}

/** 近半年每月一根柱子，最近一个月是深的。 */
function Assets({ assets }: { assets: Customer['assets'] }) {
  const first = assets[0]!, last = assets.at(-1)!;
  const top = Math.max(...assets.map((a) => a.average));
  const gap = last.average - first.average;
  return (
    <div>
      <p className="text-[0.9375rem] leading-6">月日均 {wan(last.average)}{assets.length > 1 && (Math.abs(gap) < 1 ? `，和 ${monthOf(first.month)}一样` : `，比 ${monthOf(first.month)}${gap > 0 ? '多' : '少'} ${wan(Math.abs(gap))}`)}</p>
      <ol className="mt-4 flex gap-1.5">
        {assets.map(({ month, average }) => (
          <li key={month} className="max-w-10 flex-1 text-center" title={`${monthOf(month)}，${wan(average)}`}>
            <span className="flex h-14 items-end"><i className={`w-full ${month === last.month ? 'bg-foreground' : 'bg-rule'}`} style={{ height: `max(${(100 * average) / (top || 1)}%, 2px)` }} /></span>
            <small className="mt-1.5 block text-xs leading-4 text-muted-foreground">{Number(month.slice(5))}<span className="sr-only"> 月，{wan(average)}</span></small>
          </li>
        ))}
      </ol>
    </div>
  );
}
