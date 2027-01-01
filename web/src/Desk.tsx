// 主动联系的一次谈话：左边是这位客户，中间讲当前的活动，右边是客户可能会问的。准备、通话、结束都在这里；客户来问见 Inquiry.tsx。
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Guide, RecommendedItem } from '../../src/api.ts';
import { lostIn, phaseOf, type Call, type Desk as Actions } from './call.ts';
import { CustomerPanel, dueText } from './Customer.tsx';
import { wan, whenOf } from './format.ts';
import { Questions } from './Guide.tsx';
import { useLatest } from './latest.ts';
import { maturingIn } from './needs.ts';
import { Ended } from './Next.tsx';
import { Fixed, Offer } from './Offer.tsx';
import { Unregistered } from './Phone.tsx';
import { Speech } from './Speech.tsx';
import { scriptOf } from './speech.ts';

export function Desk({ call, desk }: { call: Call; desk: Actions }) {
  const { cards: { items }, scripts } = call;
  const phase = phaseOf(call);
  // 回来看谈过的，先看没存下来的那个活动
  const [picked, setPicked] = useState(items.find((i) => lostIn(call, i.campaign))?.campaign ?? items[0]?.campaign);
  const item = items.find((i) => i.campaign === picked);
  const pick = (campaign: string) => {
    setPicked(campaign);
    if (scripts[campaign] === undefined) void desk.write(items.find((i) => i.campaign === campaign)!);
  };
  return (
    <>
      {phase === 'ready' && <Unregistered call={call} onRetry={(key) => void desk.retry(key)} />}
      <main className="mx-auto grid w-full max-w-[96rem] flex-1 animate-in gap-x-10 gap-y-12 px-[clamp(1.25rem,3.4vw,3rem)] pt-3 pb-8 duration-400 fade-in lg:grid-cols-[16rem_minmax(0,1fr)] lg:grid-rows-[auto_1fr] xl:grid-cols-[14.5rem_minmax(0,1fr)_18rem] xl:grid-rows-1 xl:gap-x-14">
        <CustomerPanel call={call} desk={desk} />
        {phase === 'ended' ? <Stage call={call} label="这次谈话" className="xl:col-span-2"><Ended call={call} desk={desk} /></Stage>
          : item ? <Recommended call={call} desk={desk} item={item} onPick={pick} />
            : <>
              <Stage call={call} label="没有推荐的活动"><Nothing call={call} /></Stage>
              <Questions call={call} desk={desk} suggestions={call.customer.opted_out ? [] : ['为什么什么都没有推荐？']} />
            </>}
      </main>
    </>
  );
}

/** 取不到现成的答案，照样能谈。 */
function Recommended({ call, desk, item, onPick }: { call: Call; desk: Actions; item: RecommendedItem; onPick: (campaign: string) => void }) {
  const { answer: guide } = useLatest<Guide>(`/api/campaigns/${item.campaign}/guide`);
  return (
    <>
      <Stage call={call} label={item.label}><Offer call={call} desk={desk} item={item} before={guide?.before ?? []} onPick={onPick} /></Stage>
      <Questions call={call} desk={desk} campaign={item.campaign} questions={guide?.questions} />
    </>
  );
}

/** 中间那一栏，顶上一行写为什么联系这位客户。 */
function Stage({ call, label, className = '', children }: { call: Call; label: string; className?: string; children: ReactNode }) {
  const stage = useRef<HTMLElement>(null);
  const phase = phaseOf(call);
  /** 接通、结束、登记了谢绝营销，按下去的按钮没有了。焦点放到中间，键盘和读屏都从这里接着走。 */
  useEffect(() => stage.current!.focus({ preventScroll: true }), [phase, call.customer.opted_out]);
  const { about, note } = occasionOf(call);
  return (
    <section ref={stage} tabIndex={-1} aria-label={label} className={`flex min-w-0 flex-col border-t border-foreground outline-none max-lg:order-first lg:col-start-2 lg:row-span-2 lg:row-start-1 xl:row-span-1 ${className}`}>
      {about && <p className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 pt-3"><b className="leading-7 font-medium">{about}</b><span className="text-[0.8125rem] leading-5 text-muted-foreground">{note}</span></p>}
      {children}
    </section>
  );
}

/** 约好的事；没有约的写快到期的那笔，再没有的写是哪个活动的名单。从名单来的，也可能正好有一件约好的。 */
function occasionOf({ entry, customer, offered, cards }: Call): { about: string | undefined; note: string } {
  const due = entry.from === 'appointment' ? entry.due : customer.appointment;
  if (due) return { about: due.reason, note: `约在 ${whenOf(due)}` };
  const [soon] = maturingIn(customer.holdings);
  const listed = entry.from === 'list' ? [...offered, ...cards.suppressed].find((c) => c.campaign === entry.campaign)?.label : undefined;
  return soon ? { about: `${soon.name}${soon.due_in === 0 ? '' : ' '}${dueText(soon.due_in)}`, note: wan(soon.amount) } : { about: listed, note: '' };
}

/**
 * 没有推荐的活动。照约好的日子打过去的，助手给一句问候，要念出来，接着谈约好的事；别的情况下它说的是给客户经理听的。
 * 登记了谢绝营销的，什么都不说。
 */
function Nothing({ call: { entry, customer, scripts } }: { call: Call }) {
  const said = scripts[''];
  if (customer.opted_out) return <h2 className="py-5 font-heading text-[2rem] leading-12 max-sm:text-2xl">已登记，以后都别再联系</h2>;
  return (
    <div aria-live="polite" className="pt-6">
      {entry.from === 'appointment' && said?.reply ? <><Speech lines={linesIn(said.reply.text)} /><Fixed reply={said.reply} /></> : <p className="text-lg leading-7">{said?.reply?.text ?? said?.error}</p>}
    </div>
  );
}
const linesIn = (text: string) => {
  const { lines, ask } = scriptOf(text, null);
  return ask === null ? lines : [...lines, ask];
};
