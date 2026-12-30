// 三样需要：多少钱，多久要用，能接受的波动。改一样就重新找，没有“查询”按钮。
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ShieldAlert, X } from 'lucide-react';
import { FLUCTUATIONS, type Fluctuation, type Needs } from '../../src/api.ts';
import { Button } from '#ui/button';
import { Card } from '#ui/card';
import { InputGroup, InputGroupAddon, InputGroupInput } from '#ui/input-group';
import { Popover, PopoverContent, PopoverTrigger } from '#ui/popover';
import { Toggle } from '#ui/toggle';
import { ToggleGroup, ToggleGroupItem } from '#ui/toggle-group';
import type { Call, Desk, Search } from './call.ts';
import { dayOf, fullDayOf, weekdayOf, yuan } from './format.ts';
import { amountFrom, amountText, availableIn, barredBy, maturingIn, partsOf, sourceOf, SPANS, SPAN_UNITS, spanOf, spanText, spanUntil, tidy, type SpanUnit } from './needs.ts';

/** 打字时停下来才去找，不是每敲一下都找一遍。 */
const SETTLE_MS = 350;

export function NeedsBar({ call: { customer, cards }, search: { needs, found, progress }, desk }: { call: Call; search: Search; desk: Desk }) {
  /** 点过名下的哪一笔。 */
  const [picked, setPicked] = useState<number | null>(null);
  const maturing = maturingIn(customer.holdings);
  const source = sourceOf(maturing, needs, picked);
  const barred = barredBy(customer);
  const fill = (part: Partial<Needs>) => void desk.fill(part);
  /** 服务算好的日子。还在找的时候是上一次的，先不写。 */
  const days = progress === 'found' ? found!.needs : null;
  return (
    <Card role="group" aria-label="客户的需要" className="shrink-0 gap-0 py-0 shadow-xl shadow-shade/5">
      <div className="@container flex flex-col gap-5 p-5 md:px-7 md:py-6">
        <Need name="多少钱" filled={needs.amount !== null || needs.available_in !== null} onClear={() => fill({ amount: null, available_in: null })}
          note={days && days.available_in !== null && `${dayOf(days.available_on)}到手`}>
          <div className="flex flex-wrap items-center gap-2">
            <Amount amount={needs.amount} onFill={(amount) => fill({ amount })} />
            {maturing.map((m) => (
              <Toggle key={m.at} variant="answer" pressed={m === source} className="h-12 max-w-full gap-2.5 rounded-full px-4 text-left"
                onPressedChange={(on) => {
                  setPicked(on ? m.at : null);
                  // 点错了再点一下就都去掉。改过金额的，金额留着，只去掉到手的日子
                  fill(on ? { amount: m.amount, available_in: availableIn(m) } : { available_in: null, ...(needs.amount === m.amount && { amount: null }) });
                }}>
                <span className="min-w-0"><span className="block truncate">{m.name}</span><span className="block truncate text-xs font-normal opacity-65">{m.due_in === 0 ? '今天到期' : `${m.due_in} 天后到期`} · {yuan(m.amount)}</span></span>
                {m === source && <X aria-hidden="true" className="animate-in opacity-65 duration-300 zoom-in-50" />}
              </Toggle>
            ))}
            {/* 助手填的、和名下哪一笔都对不上的，也看得到、去得掉 */}
            {needs.available_in !== null && source === null && (
              <Toggle variant="answer" pressed className="h-12 gap-2.5 rounded-full px-4" onPressedChange={() => fill({ available_in: null })}>{spanText(needs.available_in)}后到手<X aria-hidden="true" className="opacity-65" /></Toggle>
            )}
          </div>
        </Need>
        <div className="flex flex-col gap-x-8 gap-y-5 @2xl:flex-row @2xl:justify-between">
          <Need name="多久要用" filled={needs.needed_in !== null} onClear={() => fill({ needed_in: null })} note={days?.needed_by && `${fullDayOf(days.needed_by)}之前`}>
            <SpanPicker span={needs.needed_in} until={days?.needed_by ?? null} asOf={cards.as_of} onFill={(needed_in) => fill({ needed_in })} />
          </Need>
          <Need name="能接受的波动" filled={needs.fluctuation !== null} onClear={() => fill({ fluctuation: null })}>
            <Choices name="能接受的波动" choices={FLUCTUATIONS} value={needs.fluctuation} onPick={(fluctuation) => fill({ fluctuation: fluctuation as Fluctuation | null })} />
          </Need>
        </div>
        {barred !== null && <p className="flex items-baseline gap-3 rounded-3xl bg-muted/60 px-4 py-3 text-sm"><ShieldAlert aria-hidden="true" className="size-4 shrink-0 translate-y-0.5 text-destructive" />{barred}</p>}
      </div>
    </Card>
  );
}

/** 一样需要：名字，算出来的日子，填了的可以清掉。 */
function Need({ name, note, filled, onClear, children }: { name: string; note?: string | false | null | undefined; filled: boolean; onClear: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const clear = () => {
    onClear();
    box.current!.querySelector<HTMLElement>('input, [aria-pressed]')!.focus(); // 清掉以后这个按钮就没有了，焦点留在这一样上
  };
  return (
    <div role="group" aria-label={name} className="min-w-0">
      <p className="mb-2 flex h-6 items-center gap-2 px-1 text-sm text-muted-foreground">
        {name}{note && <span className="animate-in font-medium text-foreground duration-300 fade-in">{note}</span>}
        {filled && <Button variant="ghost" size="icon-xs" className="-ml-1 animate-in text-muted-foreground duration-300 fade-in" aria-label={`清掉${name}`} title="清掉" onClick={clear}><X /></Button>}
      </p>
      <div ref={box}>{children}</div>
    </div>
  );
}

/** 一排里选一个，再点一下就去掉。 */
const Choices = ({ name, choices, value, onPick, children }: { name: string; choices: Record<string, string>; value: string | null; onPick: (value: string | null) => void; children?: ReactNode }) => (
  <ToggleGroup variant="answer" value={value === null ? [] : [value]} onValueChange={([picked]) => onPick((picked ?? null) as string | null)} aria-label={name} className="flex-wrap gap-1.5">
    {Object.entries(choices).map(([key, label]) => <ToggleGroupItem key={key} value={key} className="rounded-full">{label}</ToggleGroupItem>)}
    {children}
  </ToggleGroup>
);

/** 停下来才算填好，走开的时候马上算。返回正在打的字，没有在打的是空的。 */
function useTyping(settle: (text: string) => void): { typing: string | null; type: (text: string) => void; leave: () => void } {
  const [typing, setTyping] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const waiting = useRef<string | null>(null);
  const done = () => {
    clearTimeout(timer.current);
    if (waiting.current !== null) settle(waiting.current);
    waiting.current = null;
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return {
    typing,
    type: (text) => {
      setTyping(text);
      waiting.current = text;
      clearTimeout(timer.current);
      timer.current = setTimeout(done, SETTLE_MS);
    },
    leave: () => {
      done();
      setTyping(null);
    },
  };
}

function Amount({ amount, onFill }: { amount: number | null; onFill: (amount: number | null) => void }) {
  // 认不出来的先不找，走开就退回上一次的
  const { typing, type, leave } = useTyping((text) => {
    const read = amountFrom(text);
    if ((read !== null || text.trim() === '') && read !== amount) onFill(read);
  });
  const text = typing ?? (amount === null ? '' : amountText(amount));
  return (
    <form className="w-44 max-md:w-full" onSubmit={(e) => { e.preventDefault(); leave(); }}>
      <InputGroup className="h-12 rounded-full">
        <InputGroupInput aria-label="金额" placeholder="不限" value={text} onChange={(e) => type(e.target.value)} onBlur={leave} maxLength={20} autoComplete="off"
          aria-invalid={typing !== null && typing.trim() !== '' && amountFrom(typing) === null} className="h-full pl-5 font-heading text-xl font-semibold placeholder:font-normal placeholder:text-muted-foreground/50 md:text-xl" />
        {text !== '' && <InputGroupAddon align="inline-end" className="pr-5 text-base">元</InputGroupAddon>}
      </InputGroup>
    </form>
  );
}

/** 最常说的几种直接点；别的数、说的是哪天的，点开“其他”填。 */
function SpanPicker({ span, until, asOf, onFill }: { span: string | null; until: string | null; asOf: string; onFill: (span: string | null) => void }) {
  const common = span !== null && tidy(span) in SPANS;
  const other = span !== null && !common;
  return (
    <Choices name="多久要用" choices={SPANS} value={span === null ? null : common ? tidy(span) : 'other'} onPick={(picked) => { if (picked !== 'other' && !(picked === null && other)) onFill(picked); }}>
      <Popover>
        <PopoverTrigger render={<ToggleGroupItem value="other" className="rounded-full" />}>{other ? spanText(span) : '其他'}</PopoverTrigger>
        <PopoverContent align="end" sideOffset={10} aria-label="多久要用" className="w-80 max-w-[calc(100vw-2rem)] gap-2.5 rounded-[2rem] p-3 shadow-xl">
          <OtherSpan span={span} until={until} asOf={asOf} onFill={onFill} />
        </PopoverContent>
      </Popover>
    </Choices>
  );
}

function OtherSpan({ span, until, asOf, onFill }: { span: string | null; until: string | null; asOf: string; onFill: (span: string) => void }) {
  const [unit, setUnit] = useState<SpanUnit>(span === null ? 'd' : partsOf(span).unit);
  /** 在日期里打到一半的。换了数字的不留着，写服务算好的那一天。 */
  const [date, setDate] = useState<string | null>(null);
  const count = (text: string, by: SpanUnit) => {
    const to = spanOf(Number(text), by);
    if (to === null) return;
    setDate(null);
    onFill(to);
  };
  const { typing, type, leave } = useTyping((text) => count(text, unit));
  const n = typing ?? (span === null ? '' : String(partsOf(span).n));
  const shown = date ?? until ?? '';
  return (
    <>
      <form className="grid grid-cols-[minmax(0,1fr)_auto] gap-2.5" onSubmit={(e) => { e.preventDefault(); leave(); }}>
        <InputGroup className="h-11 rounded-full"><InputGroupInput aria-label="多久" inputMode="numeric" autoComplete="off" value={n} onChange={(e) => type(e.target.value.replace(/\D/g, '').slice(0, 4))} onBlur={leave} aria-invalid={!!typing && spanOf(Number(typing), unit) === null} className="h-full pl-4 text-base md:text-base" /></InputGroup>
        <ToggleGroup variant="answer" size="lg" value={[unit]} onValueChange={([picked]) => { if (picked) { setUnit(picked as SpanUnit); count(n, picked as SpanUnit); } }} aria-label="单位" className="gap-1">
          {Object.entries(SPAN_UNITS).map(([key, name]) => <ToggleGroupItem key={key} value={key} className="rounded-full px-3.5">{name}</ToggleGroupItem>)}
        </ToggleGroup>
      </form>
      <InputGroup className="h-11 rounded-full">
        <InputGroupInput type="date" aria-label="哪天要用" value={shown} min={asOf} max="9999-12-31" className="h-full pl-4"
          onChange={(e) => {
            setDate(e.target.value);
            const days = spanUntil(asOf, e.target.value);
            if (days === null) return;
            setUnit('d');
            onFill(days);
          }} />
        {shown > asOf && <InputGroupAddon align="inline-end" className="pr-4 pl-0">{weekdayOf(shown)}</InputGroupAddon>}
      </InputGroup>
    </>
  );
}
