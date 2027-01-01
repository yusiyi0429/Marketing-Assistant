// 客户来问：从上往下是三样需要写成的一句话，这笔钱能放到哪一天，底下是必须照念的话和问助手。没有话术，不等模型。
import { useEffect, useRef, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import type { Customer } from '../../src/api.ts';
import { Button } from '#ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '#ui/popover';
import { Ask } from './Ask.tsx';
import { campaignsOn, unregisteredIn, type Call, type Desk, type Search } from './call.ts';
import { CustomerPanel } from './Customer.tsx';
import { wan, whenOf } from './format.ts';
import { NeedsBar } from './Needs.tsx';
import { barredBy, demandIn, limitOf } from './needs.ts';
import { Products, UNFIT_FIRST } from './Products.tsx';

export function Inquiry({ call, search, desk }: { call: Call; search: Search; desk: Desk }) {
  const { entry, customer, until } = call;
  const stage = useRef<HTMLElement>(null);
  /** 点开的那一款，空的是都收着。 */
  const [picked, setPicked] = useState<string | null>(null);
  /** 不合适的全写出来。 */
  const [all, setAll] = useState(false);
  const due = entry.from === 'appointment' ? entry.due : customer.appointment;
  const hidden = (search.found?.unfit.length ?? 0) - UNFIT_FIRST;
  const must = mustRead(call, search);

  /** 刚进来的、登记了谢绝营销的，按过的按钮没有了。焦点放到这一页，键盘和读屏都从这里接着走。 */
  useEffect(() => stage.current!.focus({ preventScroll: true }), [customer.opted_out]);
  // 结束了还有没存下来的，提示在页面顶上，可能已经滚过去了
  const stuck = until !== null && unregisteredIn(call).length > 0;
  useEffect(() => { if (stuck) scrollTo(0, 0); }, [stuck]);

  return (
    <main ref={stage} tabIndex={-1} aria-label="客户来问" className="mx-auto flex w-full max-w-[96rem] flex-1 animate-in flex-col gap-5 px-[clamp(1.25rem,3.4vw,3rem)] pt-3 duration-400 outline-none fade-in max-md:pb-8">
      {due && <Due due={due} />}
      <NeedsBar call={call} search={search} desk={desk}><Who call={call} desk={desk} /></NeedsBar>
      <Products call={call} search={search} desk={desk} picked={picked} onPick={setPicked} all={all} />
      {/* 窄屏上只有必须照念的那一条贴着底边 */}
      <div className="mt-auto flex-wrap items-center gap-x-4 gap-y-3 max-md:contents md:sticky md:bottom-0 md:z-10 md:flex md:bg-background md:pb-8 md:before:pointer-events-none md:before:absolute md:before:inset-x-0 md:before:bottom-full md:before:h-5 md:before:bg-linear-to-t md:before:from-background">
        <div role="status" className="contents">
          {must && (
            <div className="flex flex-[1_1_24rem] animate-in flex-wrap items-center gap-x-5 gap-y-2 bg-brand-soft py-3 pr-3 pl-5 duration-300 fade-in slide-in-from-bottom-2 max-md:sticky max-md:bottom-0 max-md:z-10 max-md:-mx-5 max-md:flex-none max-md:pr-5">
              <p className="flex-[1_1_15rem] text-lg leading-7"><span className="block text-[0.8125rem] leading-5 font-medium">{must.name}，必须照念</span>{must.text}</p>
              <Button variant="line" size="pill" className="border-foreground px-4.5" onClick={() => { stage.current!.focus({ preventScroll: true }); desk.markRead(must.key); }}>念过了</Button>
            </div>
          )}
        </div>
        {hidden > 0 && <Button variant="line" size="pill" className="px-4.5 font-normal max-md:self-start" aria-expanded={all} onClick={() => setAll(!all)}>{all ? '收起' : `另外 ${hidden} 款`}</Button>}
        <Ask call={call} suggestions={suggest(call, search, picked)} desk={desk} />
      </div>
    </main>
  );
}

/** 约好的事，一直看得到。输入客户号进来的，也可能正好有一件。 */
const Due = ({ due }: { due: NonNullable<Customer['appointment']> }) => (
  <p className="flex flex-wrap items-baseline gap-x-3.5 border-y py-2.5 text-[0.9375rem] leading-6"><CalendarClock aria-label="约好的事" className="size-4 shrink-0 translate-y-0.5" /><b className="min-w-0 font-medium max-md:flex-1">{due.reason}</b><span className="text-sm text-muted-foreground max-md:basis-full max-md:pl-7.5">约在 {whenOf(due)}</span></p>
);

/** 这位客户一句话，点开看资料，登记谢绝营销和约下次联系也在里面。 */
function Who({ call, desk }: { call: Call; desk: Desk }) {
  const { customer, customer: { age, risk_level: level, opted_out: optedOut, holdings }, booked } = call;
  const demand = demandIn(holdings);
  const limits = [limitOf(customer), optedOut ? '谢绝营销' : null, booked && `${whenOf(booked)} 再联系`].filter((text) => text !== null);
  return (
    <Popover>
      <PopoverTrigger className="mb-2 min-h-11 max-w-full text-left text-sm leading-5.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/40 md:text-right">
        <span className="block decoration-rule underline-offset-4 [button:hover>&]:underline">{[`${age} 岁`, level === null ? '没有风险等级' : `风险 ${level} 级`, ...(demand > 0 ? [`活期 ${wan(demand)}`] : [])].join('，')}</span>
        {limits.map((limit) => <span key={limit} className="block text-muted-foreground">{limit}</span>)}
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} aria-label="客户资料" className="max-h-(--available-height) w-96 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-none border border-rule p-5 shadow-none ring-0"><CustomerPanel call={call} desk={desk} /></PopoverContent>
    </Popover>
  );
}

/** 客户想买的、答应了的，还有话没有照念。一次只提一句，念过了再提下一句。活动的和产品的一字不差时，不用念两遍。 */
function mustRead(call: Call, { found }: Search): { key: string; name: string; text: string } | null {
  for (const product of found?.products ?? []) {
    const { name, disclosure } = product;
    if (call.inquiries[name] === 'wanted' && disclosure !== null && !call.read[name]) return { key: name, name, text: disclosure };
    for (const c of campaignsOn(call, product)) {
      if (call.answers[c.campaign]?.outcome === 'accepted' && c.disclosure !== null && !call.read[c.campaign] && !(c.disclosure === disclosure && call.read[name])) return { key: c.campaign, name: c.label, text: c.disclosure };
    }
  }
  return null;
}

/** 现成的几个问题：点开的这一款（没有点开的看期限最长的）和挨着的那一款比，没有列进来的为什么，正在做的活动。 */
function suggest(call: Call, { found }: Search, picked: string | null): string[] {
  if (found === null) return [];
  const { products, unfit } = found;
  const opened = products.findIndex((p) => p.name === picked);
  const at = opened < 0 ? products.length - 1 : opened;
  const [one, other] = [products[at], products[at + 1] ?? products[at - 1]];
  const risky = unfit.find((p) => p.reasons.some((r) => r.bar === 'over_level' || r.bar === 'fluctuation')) ?? unfit.find((p) => p.reasons.some((r) => r.bar !== 'off_sale'));
  const [campaign] = one && opened >= 0 ? campaignsOn(call, one) : [];
  return [
    ...(one && other ? [`${one.name}和${other.name}有什么不同？`] : []),
    ...(barredBy(call.customer) !== null ? ['为什么没有理财和基金？'] : risky ? [`为什么没有${risky.name}？`] : []),
    ...(campaign ? [`${campaign.label}什么时候截止？`] : []),
  ];
}
