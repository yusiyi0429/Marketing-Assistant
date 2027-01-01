// 页头中间，开始谈以后：这次谈话到哪一步，和往下走的按钮。
import { useEffect, useState } from 'react';
import { ArrowLeft, RotateCw } from 'lucide-react';
import { Button } from '#ui/button';
import { answerIn, canMiss, phaseOf, unregisteredIn, type Call, type Desk } from './call.ts';
import { clock } from './format.ts';
import { useMorph } from './morph.ts';
import { campaignAt } from './places.ts';

const BRAND = 'border-0 shadow-none hover:shadow-none';

/** 换一步就换一条，从上一条的样子动过来。 */
export const Island = ({ call, desk }: { call: Call; desk: Desk }) => <Bar key={`${call.no} ${phaseOf(call)}`} call={call} desk={desk} />;

/** 接通、没接通、结束都只有这一处。 */
function Bar({ call, desk }: { call: Call; desk: Desk }) {
  const { customerId, since } = call;
  const phase = phaseOf(call);
  const box = useMorph();
  return (
    <div ref={box} className="flex min-h-14 items-center gap-3 rounded-full bg-island p-1.5 pl-6 text-island-foreground *:animate-in *:duration-500 *:fade-in has-[[data-back]]:pl-1.5 max-sm:gap-2">
      {phase === 'ready' && <Button data-back variant="island" size="icon-pill" aria-label="不打了，返回" title="不打了，返回" onClick={desk.quit}><ArrowLeft strokeWidth={1.8} /></Button>}
      <h1 className="leading-6 font-medium">{customerId}</h1>
      {phase === 'talking' ? <Timer since={since!} /> : <span className={`text-[0.9375rem] leading-6 text-island-foreground/65 ${phase === 'ready' ? 'max-sm:sr-only' : ''}`}>{phase === 'ready' ? '准备中' : '已结束'}</span>}
      <span className="ml-auto flex gap-3 pl-1.5 max-sm:gap-2"><Steps call={call} desk={desk} /></span>
    </div>
  );
}

/** 橙色的是这一刻该按的：准备好了是接通，推荐的活动客户都答复了是结束，后面没有人了是回去。客户来问没有问完的时候，不亮。 */
function Steps({ call, desk }: { call: Call; desk: Desk }) {
  const { cards: { items }, customer, search } = call;
  const phase = phaseOf(call);
  if (phase === 'ready') {
    const waiting = !canMiss(call);
    return (
      <>
        <Button variant="island" size="pill" aria-disabled={waiting} onClick={() => void desk.miss()}>没接通</Button>
        <Button variant="brand" size="pill" className={BRAND} aria-disabled={waiting} onClick={desk.connect}>接通了</Button>
      </>
    );
  }
  if (phase === 'talking') {
    const done = search === null && (customer.opted_out || (items.length > 0 && items.every(({ campaign }) => answerIn(call, campaign) !== undefined)));
    return <Button variant={done ? 'brand' : 'island'} size="pill" className={BRAND} onClick={() => void desk.end()}>结束</Button>;
  }
  return <Button variant={search === null && desk.ahead.length === 0 ? 'brand' : 'island'} size="pill" className={BRAND} onClick={() => desk.open(null)}>{campaignAt(location.hash) === null ? '回到今天' : '回到名单'}</Button>;
}

/** 没有登记成的，在页头下面说一声。 */
export const Unregistered = ({ call, onRetry }: { call: Call; onRetry: (key: string) => void }) => unregisteredIn(call).map(({ key, what, reason }) => (
  <p key={key} role="alert" className="mx-5 mb-4 flex max-w-xl animate-in flex-wrap items-center gap-x-4 gap-y-2 self-center border border-rule bg-card py-1.5 pr-1.5 pl-5 text-sm text-destructive duration-300 fade-in slide-in-from-top-2">
    {what}没有登记：{reason}<Button variant="line" size="pill" className="px-4 text-sm font-normal" onClick={() => onRetry(key)}><RotateCw data-icon="inline-start" />重试</Button>
  </p>
));

function Timer({ since }: { since: number }) {
  const [now, setNow] = useState(since);
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className="text-[0.9375rem] leading-6 text-island-foreground/65" role="timer" aria-label="谈话时长">{clock(Math.max(0, Math.floor((now - since) / 1000)))}</span>;
}
