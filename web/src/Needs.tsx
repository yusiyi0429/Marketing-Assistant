// 三样需要写成一句话：多少钱，多久后要用，能亏多少。点开哪一样，选项出现在下面一行；没有点开时那一行是钱从哪来。改一样就重新找，没有“查询”按钮。
import { useEffect, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from 'react';
import type { Fluctuation, Needs } from '../../src/api.ts';
import { Button } from '#ui/button';
import { InputGroup, InputGroupAddon, InputGroupInput } from '#ui/input-group';
import type { Call, Desk, Search } from './call.ts';
import { wan, weekdayOf } from './format.ts';
import { amountFrom, amountText, availableIn, maturingIn, partsOf, sourceOf, SPANS, SPAN_UNITS, spanOf, spanText, spanUntil, tidy, type Maturing, type SpanUnit } from './needs.ts';

/** 打字时停下来才去找，不是每敲一下都找一遍。 */
const SETTLE_MS = 350;
const RISKS: Record<Fluctuation, string> = { none: '不能亏', small: '能接受小幅波动', large: '能接受较大波动' };
const UNSAID = { needed_in: '没说什么时候要用', fluctuation: '没说能亏多少' } as const;
type Menu = keyof typeof UNSAID;
type Picked = { at: number; before: number | null };

/** children 放在这句话的右边。 */
export function NeedsBar({ call: { customer, cards }, search: { needs, found, progress }, desk, children }: { call: Call; search: Search; desk: Desk; children: ReactNode }) {
  const [menu, setMenu] = useState<Menu | null>(null);
  /** 点过名下的哪一笔，和点之前填的金额。 */
  const [picked, setPicked] = useState<Picked | null>(null);
  const options = useRef<HTMLDivElement>(null);
  const triggers = useRef<Partial<Record<Menu, HTMLButtonElement | null>>>({});
  useEffect(() => { if (menu !== null) options.current!.querySelector<HTMLElement>('[aria-pressed=true]')!.focus(); }, [menu]);
  const fill = (part: Partial<Needs>) => void desk.fill(part);
  /** 选好就收起来，焦点回到这句话里的那一样。 */
  const close = () => {
    triggers.current[menu!]!.focus();
    setMenu(null);
  };
  const pick = (part: Partial<Needs>) => {
    fill(part);
    close();
  };
  const blank = (which: Menu, text: string) => (
    <button type="button" ref={(el) => { triggers.current[which] = el; }} aria-expanded={menu === which} onClick={() => setMenu(menu === which ? null : which)}
      className={`${BLANK} cursor-pointer px-6 ${which === 'needed_in' && needs.needed_in !== null ? 'border-2 border-brand bg-brand-soft' : 'border-foreground'}`}>{text}</button>
  );
  return (
    <div role="group" aria-label="客户的需要" className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
        <div className="flex min-w-0 flex-[999_1_40rem] flex-wrap items-center gap-x-3 gap-y-2 font-heading text-[clamp(1.5rem,6.4vw,2rem)] leading-15">
          <span className="flex items-center gap-3"><Amount amount={needs.amount} onFill={(amount) => fill({ amount })} onFocus={() => setMenu(null)} />元，</span>
          <span className="flex items-center gap-3">{blank('needed_in', needs.needed_in === null ? UNSAID.needed_in : spanText(needs.needed_in))}{needs.needed_in === null ? '，' : '后要用，'}</span>
          {blank('fluctuation', needs.fluctuation === null ? UNSAID.fluctuation : RISKS[needs.fluctuation])}
        </div>
        {children}
      </div>
      <div ref={options} role="group" aria-label={menu === null ? '钱从哪来' : menu === 'needed_in' ? '多久后要用' : '能亏多少'} onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Escape' && menu !== null) close(); }} className="flex min-h-11 flex-wrap items-center gap-2">
        {menu === null && <Source needs={needs} maturing={maturingIn(customer.holdings)} picked={picked} onPick={(to, part) => { setPicked(to); fill(part); }} />}
        {menu === 'needed_in' && <Spans span={needs.needed_in} until={progress === 'found' ? found!.needs.needed_by : null} asOf={cards.as_of} onPick={(needed_in) => pick({ needed_in })} onFill={(needed_in) => fill({ needed_in })} onDone={close} />}
        {menu === 'fluctuation' && <>
          {Object.entries(RISKS).map(([key, name]) => <Option key={key} aria-pressed={needs.fluctuation === key} onClick={() => pick({ fluctuation: key as Fluctuation })}>{name}</Option>)}
          <Option aria-pressed={needs.fluctuation === null} onClick={() => pick({ fluctuation: null })}>{UNSAID.fluctuation}</Option>
        </>}
      </div>
    </div>
  );
}

/** 句子里能改的一处。 */
const BLANK = 'h-15 max-w-full rounded-full border text-[clamp(1.375rem,6vw,1.875rem)] leading-10 outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/30';
const Option = (props: ComponentProps<typeof Button>) => <Button variant="line" size="pill" className="h-auto min-h-11 max-w-full px-4.5 py-2 text-left font-normal whitespace-normal" {...props} />;

/** 钱从哪来：现在就有，或者等名下的哪一笔到期。 */
function Source({ needs, maturing, picked, onPick }: { needs: Needs; maturing: Maturing[]; picked: Picked | null; onPick: (picked: Picked | null, part: Partial<Needs>) => void }) {
  const source = sourceOf(maturing, needs, picked?.at ?? null);
  /** 金额是点了那一笔才带过来的，换回去就还原。改过的留着。 */
  const before = picked !== null && source?.at === picked.at && needs.amount === source.amount ? picked.before : needs.amount;
  const now = () => onPick(null, { available_in: null, amount: before });
  return (
    <>
      <Option aria-pressed={needs.available_in === null && source === null} onClick={now}>钱现在就有</Option>
      {maturing.map((m) => (
        <Option key={m.at} aria-pressed={m === source} onClick={() => onPick({ at: m.at, before }, { amount: m.amount, available_in: availableIn(m) })}>{m.due_in === 0 ? `${m.name}今天到期，有 ${wan(m.amount)}` : `等${m.name}到期，${m.due_in} 天后有 ${wan(m.amount)}`}</Option>
      ))}
      {/* 助手填的、和名下哪一笔都对不上的，也看得到、去得掉 */}
      {needs.available_in !== null && source === null && <Option aria-pressed onClick={now}>{spanText(needs.available_in)}后才有</Option>}
    </>
  );
}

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

function Amount({ amount, onFill, onFocus }: { amount: number | null; onFill: (amount: number | null) => void; onFocus: () => void }) {
  // 认不出来的先不找，走开就退回上一次的
  const { typing, type, leave } = useTyping((text) => {
    const read = amountFrom(text);
    if ((read !== null || text.trim() === '') && read !== amount) onFill(read);
  });
  const text = typing ?? (amount === null ? '' : amountText(amount));
  const unread = typing !== null && typing.trim() !== '' && amountFrom(typing) === null;
  return (
    <form className="relative min-w-33" onSubmit={(e) => { e.preventDefault(); leave(); }}>
      {/* 垫在下面量宽度的，打得长就跟着变宽 */}
      <span aria-hidden="true" className={`${BLANK} invisible block px-5 whitespace-pre`}>{text || '多少'}</span>
      <input aria-label="多少钱" placeholder="多少" value={text} onChange={(e) => type(e.target.value)} onFocus={(e) => { onFocus(); e.target.select(); }} onBlur={leave} maxLength={20} autoComplete="off" aria-invalid={unread}
        className={`${BLANK} absolute inset-0 w-full bg-transparent px-3 pb-1.25 text-center placeholder:text-muted-foreground ${unread ? 'border-destructive' : text === '' ? 'border-dashed border-rule' : 'border-foreground'}`} />
    </form>
  );
}

/** 最常说的几种直接点；别的数、说的是哪天的，点“其他”填。 */
function Spans({ span, until, asOf, onPick, onFill, onDone }: { span: string | null; until: string | null; asOf: string; onPick: (span: string | null) => void; onFill: (span: string) => void; onDone: () => void }) {
  const common = span !== null && tidy(span) in SPANS ? tidy(span) : null;
  const [other, setOther] = useState(span !== null && common === null);
  return (
    <>
      {Object.entries(SPANS).map(([key, name]) => <Option key={key} aria-pressed={!other && common === key} onClick={() => onPick(key)}>{name}</Option>)}
      <Option aria-pressed={other} aria-expanded={other} onClick={() => setOther(!other)}>其他</Option>
      {other && <OtherSpan span={span} until={until} asOf={asOf} onFill={onFill} onDone={onDone} />}
      <Option aria-pressed={!other && span === null} onClick={() => onPick(null)}>{UNSAID.needed_in}</Option>
    </>
  );
}

const FIELD = 'h-11 w-auto rounded-full border-rule bg-card dark:bg-card';
function OtherSpan({ span, until, asOf, onFill, onDone }: { span: string | null; until: string | null; asOf: string; onFill: (span: string) => void; onDone: () => void }) {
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
      <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); leave(); onDone(); }}>
        <InputGroup className={FIELD}><InputGroupInput autoFocus aria-label="多久" inputMode="numeric" autoComplete="off" value={n} onChange={(e) => type(e.target.value.replace(/\D/g, '').slice(0, 4))} onBlur={leave} aria-invalid={!!typing && spanOf(Number(typing), unit) === null} className="h-full w-18 px-4 text-center text-base md:text-base" /></InputGroup>
        {Object.entries(SPAN_UNITS).map(([key, name]) => <Option key={key} aria-pressed={unit === key} onClick={() => { setUnit(key as SpanUnit); count(n, key as SpanUnit); }}>{name}</Option>)}
      </form>
      <InputGroup className={FIELD}>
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
