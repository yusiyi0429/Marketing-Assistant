// 页头中间那一块：没有在谈时输入客户号，开始谈以后变成这次谈话，是同一个东西。
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, PhoneMissed, RotateCw, UserRound } from 'lucide-react';
import { Button } from '#ui/button';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '#ui/input-group';
import { Kbd } from '#ui/kbd';
import { canMiss, unregisteredIn, type Call, type Desk } from './call.ts';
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

/** 斜杠跳到输入框，手不离键盘。中文输入法下这个键出来的是顿号，所以看的是键位。 */
export function useSlash() {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const jump = (e: KeyboardEvent) => {
      if (e.code !== 'Slash' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || (e.target instanceof Element && e.target.matches('input, textarea'))) return;
      e.preventDefault();
      input.current?.focus();
    };
    addEventListener('keydown', jump);
    return () => removeEventListener('keydown', jump);
  }, []);
  return input;
}

/** 客户来问的，输入客户号就开始谈。 */
export function Dial({ desk: { connecting, start } }: { desk: Desk }) {
  const [customerId, setCustomerId] = useState('');
  const [refused, setRefused] = useState<string | null>(null);
  const input = useSlash();
  const box = useMorph();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setRefused(null);
    setRefused(await start(customerId, { from: 'typed' }));
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="relative">
      <InputGroup ref={box} className={`h-12 rounded-full bg-card pl-1.5 shadow-lg shadow-shade/6 sm:w-72 dark:bg-card ${refused === null ? '' : 'animate-shake'}`}>
        <InputGroupAddon><UserRound /></InputGroupAddon>
        <InputGroupInput ref={input} id="customer" className="h-full text-base md:text-base" value={customerId} onChange={(e) => { setCustomerId(e.target.value.replace(/\D/g, '').slice(0, 18)); setRefused(null); }}
          aria-label="客户号" placeholder="客户号" required inputMode="numeric" autoComplete="off" aria-invalid={refused !== null} aria-describedby="refused" />
        <InputGroupAddon align="inline-end" className="pr-2.5">
          <Kbd className="group-focus-within/input-group:hidden max-md:hidden">/</Kbd>
          <InputGroupButton type="submit" variant="default" size="icon-sm" className="size-9 rounded-full" aria-label="开始谈" aria-disabled={connecting !== null}><ArrowRight /></InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      <p id="refused" role="alert" className={refused === null ? 'sr-only' : 'absolute top-full left-1/2 z-10 mt-2 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 animate-in rounded-full bg-card px-4 py-2 text-sm text-destructive shadow-lg shadow-shade/10 duration-300 fade-in slide-in-from-top-1'}>{refused}</p>
    </form>
  );
}

/** 唯一能结束的地方。主动联系的答复都记了，结束就亮起来；客户来问没有问完的时候，不亮。 */
export function Island({ call, desk }: { call: Call; desk: Desk }) {
  const { customerId, since, until, cards, answers, search } = call;
  const done = search === null && cards.items.length > 0 && cards.items.every(({ campaign }) => answers[campaign] !== undefined);
  const box = useMorph();
  return (
    <div ref={box} className="flex h-12 items-center gap-3 rounded-full bg-island pr-1.5 pl-5 text-island-foreground shadow-xl shadow-shade/15 *:animate-in *:duration-500 *:fade-in">
      <h1 className="font-medium">{customerId}</h1>
      <Timer since={since} until={until} />
      <span className="ml-auto flex gap-1.5">
        {canMiss(call) && <Button variant="island" onClick={() => void desk.miss()}><PhoneMissed data-icon="inline-start" />没接通</Button>}
        {until === null
          ? <Button variant={done ? 'brand' : 'island'} className="shadow-none" onClick={() => void desk.end()}>结束</Button>
          : <Button variant="island" onClick={() => desk.open(null)}>返回</Button>}
      </span>
    </div>
  );
}

/** 结束以后还没有登记成的，在页头下面说一声。 */
export const Unregistered = ({ call, onRetry }: { call: Call; onRetry: (key: string) => void }) => unregisteredIn(call).map(({ key, what, reason }) => (
  <p key={key} role="alert" className="mx-4 mb-4 flex max-w-xl animate-in items-center gap-3 self-center rounded-3xl bg-card py-1.5 pr-1.5 pl-4 text-sm text-destructive shadow-lg shadow-shade/8 duration-300 fade-in slide-in-from-top-2">
    {what}没有登记：{reason}<Button variant="secondary" size="sm" onClick={() => onRetry(key)}><RotateCw data-icon="inline-start" />重试</Button>
  </p>
));

function Timer({ since, until }: { since: number; until: number | null }) {
  const [now, setNow] = useState(since);
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className="min-w-11 text-island-foreground/65" role="timer" aria-label="谈话时长">{clock(Math.max(0, Math.floor(((until ?? now) - since) / 1000)))}</span>;
}
