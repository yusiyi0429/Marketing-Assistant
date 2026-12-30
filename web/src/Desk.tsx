// 通话中：左边是这位客户，中间一张卡讲当前的活动，右边随时问助手。
import { useEffect, useRef, useState } from 'react';
import { BellOff, Headset } from 'lucide-react';
import { Card } from '#ui/card';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '#ui/empty';
import { Assistant } from './Assistant.tsx';
import type { Call, Desk as Actions, Said } from './call.ts';
import { CustomerPanel } from './Customer.tsx';
import { Offer } from './Offer.tsx';
import { clausesOf } from './speech.ts';

/** 记下以后停一下再翻页，让坐席看清记的是什么。 */
const TURN_AFTER = 550;

export function Desk({ call, desk }: { call: Call; desk: Actions }) {
  const { cards: { items }, customer: { opted_out: optedOut }, scripts, outcomes, until, unsaved, untouched } = call;
  const [picked, setPicked] = useState(items[0]?.campaign ?? '');
  /** 按下去的按钮翻页后就换了意思，或者没有了。焦点放到这张卡上，键盘和读屏都从新的一页接着走。 */
  const stage = useRef<HTMLElement>(null);
  const item = items.find((i) => i.campaign === picked);
  const recorded = outcomes[picked] !== undefined;

  const pick = (campaign: string) => {
    setPicked(campaign);
    if (scripts[campaign] === undefined && until === null) void desk.write(items.find((i) => i.campaign === campaign)!);
  };

  useEffect(() => stage.current!.focus({ preventScroll: true }), [optedOut]);

  // 挂断了还有没存下来的，提示和各活动的记号都在页面顶上，窄屏上可能已经滚过去了
  const stuck = until !== null && (untouched !== null || Object.values(unsaved).some((u) => u?.reason));
  useEffect(() => { if (stuck) scrollTo(0, 0); }, [stuck]);

  // 当前这个刚记下，就翻到下一个还没有记的。从当前这个往后找，找到头再从第一个找
  const seen = useRef({ picked, recorded });
  useEffect(() => {
    const before = seen.current;
    seen.current = { picked, recorded };
    if (before.picked !== picked || before.recorded || !recorded) return;
    const at = items.findIndex((i) => i.campaign === picked);
    const next = [...items.slice(at + 1), ...items.slice(0, at)].find((i) => outcomes[i.campaign] === undefined);
    if (next === undefined) return;
    const timer = setTimeout(() => {
      if (stage.current!.contains(document.activeElement)) stage.current!.focus({ preventScroll: true });
      pick(next.campaign);
    }, TURN_AFTER);
    return () => clearTimeout(timer);
  }, [picked, recorded, until]);

  return (
    <main className="mx-auto grid w-full max-w-[96rem] flex-1 animate-in gap-5 duration-400 fade-in px-4 pb-4 md:min-h-0 md:grid-cols-[minmax(0,1fr)_19rem] md:grid-rows-[auto_minmax(0,1fr)] md:px-6 md:pb-6 xl:grid-cols-[17.5rem_minmax(0,1fr)_17.5rem] xl:grid-rows-1 xl:gap-7 min-[90rem]:grid-cols-[19rem_minmax(0,1fr)_19rem]">
      <CustomerPanel customer={call.customer} onOptOut={desk.optOut} />
      <section ref={stage} tabIndex={-1} aria-label={item?.label ?? '没有推荐的活动'} className="min-w-0 outline-none max-md:order-first md:col-start-1 md:row-span-2 md:row-start-1 md:min-h-0 xl:col-start-2 xl:row-span-1">
        {item ? <Offer call={call} desk={desk} item={item} onPick={pick} /> : <Nothing said={scripts['']} optedOut={optedOut} />}
      </section>
      <Assistant call={call} item={item} desk={desk} />
    </main>
  );
}

/** 没有推荐的活动。接通时就没有的，助手会说一句；中途登记了谢绝营销的没有。 */
const Nothing = ({ said, optedOut }: { said: Said | undefined; optedOut: boolean }) => (
  <Card className="h-full shadow-xl shadow-shade/5">
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon" className="size-16 rounded-full [&_svg]:size-7">{optedOut ? <BellOff /> : <Headset />}</EmptyMedia>
        {optedOut && <EmptyTitle className="text-2xl">谢绝营销</EmptyTitle>}
        <EmptyDescription className="text-base" aria-live="polite">{clausesOf(said?.reply?.text ?? said?.error ?? '').map((clause, i) => <span key={i} className="inline-block">{clause}</span>)}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  </Card>
);
