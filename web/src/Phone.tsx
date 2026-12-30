// 电话。没有来电时是页面中间的号码框，接通后缩成顶上的通话条，是同一个东西。
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Phone, PhoneOff, RotateCw } from 'lucide-react';
import { Button } from '#ui/button';
import { InputGroup, InputGroupAddon, InputGroupInput } from '#ui/input-group';
import type { Call, Desk } from './call.ts';
import { clock } from './format.ts';

/** 上一个消失时的位置、大小和颜色。 */
let before: { box: DOMRect; color: string } | null = null;

/** 从上一个的样子动到自己的样子。动的是元素本身，不是浏览器的截图，动到一半也点得到。 */
function useMorph() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    scrollTo(0, 0); // 换了一页，从头看起
    const el = ref.current!;
    const look = () => ({ box: el.getBoundingClientRect(), color: getComputedStyle(el).backgroundColor });
    const { box: to, color } = look();
    let run: Animation | undefined;
    if (before !== null && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const { box: from, color: old } = before;
      run = el.animate({
        width: [`${from.width}px`, `${to.width}px`], height: [`${from.height}px`, `${to.height}px`],
        margin: [`${(to.height - from.height) / 2}px ${(to.width - from.width) / 2}px`, '0px'], // 占的地方不变，旁边的不跟着动
        translate: [`${from.x - to.x + (from.width - to.width) / 2}px ${from.y - to.y + (from.height - to.height) / 2}px`, '0px 0px'],
        backgroundColor: [old, color], zIndex: [30, 30], // 从页头底下出来，要盖在页头上面
      }, { duration: 520, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' });
    }
    return () => { before = look(); run?.cancel(); };
  }, []);
  return ref;
}

export function Dial({ desk: { connecting, refused, answer }, trouble }: { desk: Desk; trouble: string | null }) {
  const [customerId, setCustomerId] = useState('');
  const box = useMorph();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void answer(customerId);
  };
  const problem = refused ?? trouble;
  return (
    <form onSubmit={submit} className="relative w-full max-w-md">
      {problem === null && [0, 1.5, 3].map((delay) => <span key={delay} style={{ animationDelay: `${delay}s` }} className="pointer-events-none absolute inset-x-0 top-0 h-16 animate-wait rounded-full outline outline-foreground/15" />)}
      <InputGroup ref={box} className={`relative h-16 rounded-full bg-card pl-3 shadow-xl shadow-shade/8 dark:bg-card ${refused === null ? '' : 'animate-shake'}`}>
        <InputGroupAddon><Phone className={`size-5 ${connecting === null ? '' : 'animate-ring'}`} /></InputGroupAddon>
        <InputGroupInput id="customer" className="h-full text-lg md:text-lg" value={customerId} onChange={(e) => setCustomerId(e.target.value.replace(/\D/g, '').slice(0, 18))}
          aria-label="客户号" placeholder="客户号" autoFocus required inputMode="numeric" autoComplete="off"
          aria-invalid={refused !== null} aria-describedby="refused" />
        <InputGroupAddon align="inline-end" className="pr-2"><Button type="submit" variant="brand" size="xl" className="rounded-full" aria-disabled={connecting !== null}>接听</Button></InputGroupAddon>
      </InputGroup>
      <p id="refused" role="alert" className="mt-3 min-h-5 text-center text-sm text-destructive">{problem}</p>
    </form>
  );
}

/** 唯一能挂断的地方。结果都记了，挂断就亮起来。 */
export function Island({ call, desk }: { call: Call; desk: Desk }) {
  const { customerId, since, until, cards, outcomes } = call;
  const done = cards.items.every(({ campaign }) => outcomes[campaign] !== undefined);
  const box = useMorph();
  return (
    <div ref={box} className="flex h-12 items-center gap-3 rounded-full bg-island pr-1.5 pl-5 text-island-foreground shadow-xl shadow-shade/15 *:animate-in *:duration-500 *:fade-in">
      <h1 className="font-medium">{customerId}</h1>
      <Timer since={since} until={until} />
      {until === null
        ? <Button variant={done ? 'brand' : 'island'} className="ml-auto shadow-none" onClick={() => void desk.hangUp()}><PhoneOff data-icon="inline-start" />挂断</Button>
        : <Button variant="island" className="ml-auto" onClick={() => desk.open(null)}>关闭</Button>}
    </div>
  );
}

/** 挂断以后还没有登记成的，在通话条下面说一声。 */
export const Unregistered = ({ what, reason, onRetry }: { what: string; reason: string; onRetry: () => void }) => (
  <p role="alert" className="mx-4 mb-4 flex max-w-xl animate-in items-center gap-3 self-center rounded-3xl bg-card py-1.5 pr-1.5 pl-4 text-sm text-destructive shadow-lg shadow-shade/8 duration-300 fade-in slide-in-from-top-2">
    {what}没有登记：{reason}<Button variant="secondary" size="sm" onClick={onRetry}><RotateCw data-icon="inline-start" />重试</Button>
  </p>
);

function Timer({ since, until }: { since: number; until: number | null }) {
  const [now, setNow] = useState(since);
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className="min-w-11 text-island-foreground/65" role="timer" aria-label="通话时长">{clock(Math.max(0, Math.floor(((until ?? now) - since) / 1000)))}</span>;
}
