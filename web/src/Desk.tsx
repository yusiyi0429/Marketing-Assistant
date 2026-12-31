// 谈话中的三栏：左边是这位客户，右边随时问助手。中间主动联系时一张卡讲当前的活动，客户来问时见 Inquiry.tsx。
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { BellOff, CalendarClock, MessagesSquare } from 'lucide-react';
import type { Customer } from '../../src/api.ts';
import { Card } from '#ui/card';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '#ui/empty';
import { Assistant } from './Assistant.tsx';
import { lostIn, unregisteredIn, type Call, type Desk as Actions, type Said } from './call.ts';
import { CustomerPanel } from './Customer.tsx';
import { whenOf } from './format.ts';
import { Offer, Written } from './Offer.tsx';
import { clausesOf } from './speech.ts';

/** 记下以后停一下再翻页，看得清记的是什么。婉拒的多停一会儿，想选原因的来得及；不选也自己翻过去。 */
const TURN_AFTER = 550;
const TURN_AFTER_DECLINED = 4000;

/** 三栏的架子，两种谈话共用。stage 是中间那一栏，suggestions 是现成的几个问题。 */
export function Bench({ call, desk, stage, label, suggestions, children }: { call: Call; desk: Actions; stage: RefObject<HTMLElement | null>; label: string; suggestions: string[]; children: ReactNode }) {
  const { entry, customer, until, unsaved } = call;
  const due = entry.from === 'appointment' ? entry.due : customer.appointment;

  /** 按下去的按钮翻页后就换了意思，或者没有了。焦点放到中间，键盘和读屏都从新的一页接着走。 */
  useEffect(() => stage.current!.focus({ preventScroll: true }), [customer.opted_out]);

  // 结束了还有没存下来的，提示和各活动的记号都在页面顶上，窄屏上可能已经滚过去了
  const stuck = until !== null && (unregisteredIn(call).length > 0 || Object.values(unsaved).some((u) => u?.reason));
  useEffect(() => { if (stuck) scrollTo(0, 0); }, [stuck]);

  return (
    <main className="mx-auto grid w-full max-w-[96rem] flex-1 animate-in gap-5 duration-400 fade-in px-4 pb-4 md:min-h-0 md:grid-cols-[minmax(0,1fr)_19rem] md:grid-rows-[auto_minmax(0,1fr)] md:px-6 md:pb-6 xl:grid-cols-[17.5rem_minmax(0,1fr)_17.5rem] xl:grid-rows-1 xl:gap-7 min-[90rem]:grid-cols-[19rem_minmax(0,1fr)_19rem]">
      <CustomerPanel call={call} desk={desk} />
      <section ref={stage} tabIndex={-1} aria-label={label} className="flex min-w-0 flex-col gap-3 outline-none max-md:order-first md:col-start-1 md:row-span-2 md:row-start-1 md:min-h-0 xl:col-start-2 xl:row-span-1">
        {due && <Due due={due} />}
        {children}
      </section>
      <Assistant call={call} suggestions={suggestions} desk={desk} />
    </main>
  );
}

export function Desk({ call, desk }: { call: Call; desk: Actions }) {
  const { entry, cards: { items, suppressed }, customer, scripts, answers, until } = call;
  // 回来看谈过的，先看没存下来的那个活动
  const [picked, setPicked] = useState(items.find((i) => lostIn(call, i.campaign))?.campaign ?? items[0]?.campaign ?? '');
  const stage = useRef<HTMLElement>(null);
  const item = items.find((i) => i.campaign === picked);
  const answer = answers[picked];
  const recorded = answer !== undefined;
  /** 正在选婉拒的原因，或者正在填约哪天，先不翻页。 */
  const [lingering, setLingering] = useState(false);

  const pick = (campaign: string) => {
    setPicked(campaign);
    setLingering(false);
    if (scripts[campaign] === undefined && until === null) void desk.write(items.find((i) => i.campaign === campaign)!);
  };

  // 当前这个刚记下，就翻到下一个还没有记的。从当前这个往后找，找到头再从第一个找
  const seen = useRef({ picked, recorded, turning: false });
  const noReason = answer?.outcome === 'declined' && answer.reason === undefined;
  useEffect(() => {
    const before = seen.current;
    const turning = recorded && before.picked === picked && (before.turning || !before.recorded);
    seen.current = { picked, recorded, turning };
    if (!turning || lingering) return;
    const at = items.findIndex((i) => i.campaign === picked);
    const next = [...items.slice(at + 1), ...items.slice(0, at)].find((i) => answers[i.campaign] === undefined);
    if (next === undefined) return;
    const timer = setTimeout(() => {
      if (stage.current!.contains(document.activeElement)) stage.current!.focus({ preventScroll: true });
      pick(next.campaign);
    }, noReason ? TURN_AFTER_DECLINED : TURN_AFTER);
    return () => clearTimeout(timer);
  }, [picked, recorded, noReason, lingering, until]);

  return (
    <Bench call={call} desk={desk} stage={stage} label={item?.label ?? '没有推荐的活动'}
      suggestions={[item ? `${item.label}什么时候截止？` : '为什么什么都没有推荐？', ...suppressed.slice(0, 2).map((held) => `为什么没有推荐${held.label}？`)]}>
      <div className="min-h-0 flex-1">{item ? <Offer call={call} desk={desk} item={item} onPick={pick} onLinger={setLingering} /> : <Nothing said={scripts['']} optedOut={customer.opted_out} greets={entry.from === 'appointment'} />}</div>
    </Bench>
  );
}

/** 约好的事，一直看得到。从名单来的、输入客户号的，也可能正好有一件：记了答复，那件就算办完了。 */
const Due = ({ due }: { due: NonNullable<Customer['appointment']> }) => (
  <p className="flex animate-in items-baseline gap-x-3 rounded-3xl bg-card px-5 py-3 shadow-sm duration-500 fade-in max-md:flex-wrap">
    <CalendarClock aria-label="约好的事" className="size-4 shrink-0 translate-y-0.5" /><b className="min-w-0 font-medium max-md:flex-1">{due.reason}</b><span className="ml-auto shrink-0 text-sm text-muted-foreground max-md:ml-7 max-md:basis-full">约在 {whenOf(due)}</span>
  </p>
);

/**
 * 没有推荐的活动。照约好的日子打过去的，助手给一句问候，要念出来，接着谈约好的事；别的情况下它说的是给客户经理听的。
 * 中途登记了谢绝营销的，什么都不说。
 */
function Nothing({ said, optedOut, greets }: { said: Said | undefined; optedOut: boolean; greets: boolean }) {
  if (!optedOut && greets && said?.reply) return <Card className="@container h-full justify-center px-5 shadow-xl shadow-shade/5 md:px-10"><div aria-live="polite"><Written reply={said.reply} disclosures={[]} read={false} /></div></Card>;
  return (
    <Card className="h-full shadow-xl shadow-shade/5">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon" className="size-16 rounded-full [&_svg]:size-7">{optedOut ? <BellOff /> : <MessagesSquare />}</EmptyMedia>
          {optedOut && <EmptyTitle className="text-2xl">谢绝营销</EmptyTitle>}
          <EmptyDescription className="text-base" aria-live="polite">{clausesOf(optedOut ? '' : said?.reply?.text ?? said?.error ?? '').map((clause, i) => <span key={i} className="inline-block">{clause}</span>)}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </Card>
  );
}
