// 客户对一个活动的答复：三个按钮，和接着要补的：婉拒为什么，改天是哪天。通话、结束、客户来问都用这几样。
import { useRef, useState, type ReactNode } from 'react';
import { RotateCw } from 'lucide-react';
import { DECLINE_REASONS, type DeclineReason } from '../../src/api.ts';
import { addDays } from '../../src/dates.ts';
import { Button } from '#ui/button';
import { Book, SOON } from './Booking.tsx';
import { answerIn, CHOICES, lostIn, mustRead, type Call, type Desk } from './call.ts';
import { QuoteForm } from './Customer.tsx';
import { weekdayOf, whenOf } from './format.ts';

/** 点开在补哪一样。 */
export type Opened = 'declined' | 'callback' | null;
type Of = { call: Call; desk: Desk; campaign: string; label: string };
const CHIP = 'px-4 text-sm font-normal aria-pressed:bg-clip-border';

/** 改天再聊没有另外写事由的。 */
const again = (label: string) => `再聊${label}`;
/** 婉拒的原因，约在哪天和什么事。没有的是空的。 */
export function detailIn(call: Call, campaign: string): string {
  const { outcome, reason } = answerIn(call, campaign) ?? {};
  if (outcome !== 'callback') return reason ? DECLINE_REASONS[reason] : '';
  const { booked, offered } = call;
  if (booked?.campaign !== campaign) return '';
  return offered.some((i) => i.campaign === campaign && again(i.label) === booked.reason) ? whenOf(booked) : `${whenOf(booked)}，${booked.reason}`;
}

/** 没有记下来的答复：是什么，为什么，再存一次。 */
export function Lost({ call, desk, of }: { call: Call; desk: Desk; of: string }) {
  const lost = lostIn(call, of);
  return lost && <p role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">{lost.answer}没有记下：{lost.reason}<Button variant="line" size="pill" className={CHIP} onClick={() => void desk.retry(of)}><RotateCw data-icon="inline-start" />重试</Button></p>;
}

/** 点一下就记下，点错了再点别的；再点一次同一个不算取消。改天再聊要选了日子才记。有话必须照念、还没有念过的，采纳点不了。 */
export function Choices({ call, desk, campaign, label, opened, onOpen, className = '', button }: Of & { opened: Opened; onOpen: (opened: Opened) => void; className?: string; button: string }) {
  const answer = answerIn(call, campaign)?.outcome;
  const locked = answer !== 'accepted' && mustRead(call, campaign);
  const record = (outcome: 'accepted' | 'declined') => {
    void desk.record(campaign, { outcome });
    onOpen(null);
  };
  const look = `border-foreground aria-pressed:bg-clip-border ${button}`;
  return (
    <div role="group" aria-label={`${label}，客户的答复`} className={`flex ${className}`}>
      <Button variant="line" size="pill" className={`${look} ${locked ? 'cursor-not-allowed border-border text-muted-foreground hover:bg-transparent active:scale-100!' : ''}`} aria-pressed={answer === 'accepted'} aria-disabled={locked} title={locked ? '必须照念的还没有念' : undefined}
        onClick={() => { if (!locked && answer !== 'accepted') record('accepted'); }}>{CHOICES.accepted}</Button>
      <Button variant="line" size="pill" className={look} aria-pressed={answer === 'declined'} onClick={() => { if (answer === 'declined') onOpen(opened === 'declined' ? null : 'declined'); else record('declined'); }}>{CHOICES.declined}</Button>
      <Button variant="line" size="pill" className={`${look} aria-expanded:bg-muted aria-pressed:aria-expanded:bg-primary`} aria-pressed={answer === 'callback'} aria-expanded={opened === 'callback'} onClick={() => onOpen(opened === 'callback' ? null : 'callback')}>{CHOICES.callback}</Button>
    </div>
  );
}

/** 接着要补的。onDone 是补完了，这几个按钮要收起来。 */
export function Follow({ opened, onDone, ...of }: Of & { opened: Opened; onDone: () => void }) {
  if (opened === null) return null;
  return <div className="flex animate-in flex-col gap-3 duration-300 fade-in slide-in-from-bottom-2">{opened === 'callback' ? <Days {...of} onDone={onDone} /> : <Reasons {...of} onDone={onDone} />}</div>;
}

/** 点哪天就约在哪天。要写几点、改事由的，点“选日子”。 */
function Days({ call: { booked, cards, unsaved }, desk, campaign, label, onDone }: Of & { onDone: () => void }) {
  const mine = booked?.campaign === campaign ? booked : null;
  const reason = mine?.reason ?? again(label);
  const params = unsaved[campaign]?.attempt.params; // 没有约成的，填过的还在
  return (
    <div role="group" aria-label={`${label}，改天是哪天`} className="flex flex-wrap gap-2">
      {SOON.map(([days, name]) => {
        const date = addDays(cards.as_of, days);
        return <Button key={days} variant="line" size="pill" className={CHIP} aria-pressed={mine?.date === date} onClick={() => { void desk.book({ date, time: '', reason }, campaign); onDone(); }}>{name}<span className="text-xs opacity-65">{weekdayOf(date)}</span></Button>;
      })}
      <Book trigger={<Button variant="line" size="pill" className={CHIP}>选日子</Button>} label={`${label}，约时间`} side="top" align="start" asOf={cards.as_of}
        initial={params?.date ? { date: params.date as string, time: (params.time ?? '') as string, reason: params.reason as string } : { date: booked?.date ?? '', time: booked?.time ?? '', reason }}
        onBook={async (booking) => {
          const refused = await desk.book(booking, campaign);
          if (refused === null) onDone();
          return refused;
        }} />
    </div>
  );
}

/** 婉拒的原因。客户说以后都别再联系的，写下原话就登记谢绝营销。 */
function Reasons({ call, desk, campaign, onDone }: Of & { onDone: () => void }) {
  const reason = answerIn(call, campaign)?.reason;
  const [quoting, setQuoting] = useState(false);
  return (
    <>
      <div role="group" aria-label="婉拒的原因" className="flex flex-wrap gap-2">
        {Object.entries(DECLINE_REASONS).map(([key, name]) => (
          <Button key={key} variant="line" size="pill" className={CHIP} aria-pressed={reason === key} onClick={() => { if (reason !== key) void desk.record(campaign, { outcome: 'declined', reason: key as DeclineReason }); onDone(); }}>{name}</Button>
        ))}
        <Button variant="line" size="pill" className={`border-foreground aria-expanded:bg-muted ${CHIP}`} aria-expanded={quoting} onClick={() => setQuoting(!quoting)}>以后都别再联系</Button>
      </div>
      {quoting && <QuoteForm onSubmit={desk.optOut} />}
    </>
  );
}

/** 一行写完一个活动的答复。婉拒没有说原因的，原因列在下面，选了就收起来，再点婉拒能改。children 是按钮左边的，里面自己写细节。 */
export function Answers({ children, ...of }: Of & { children?: ReactNode }) {
  const { call, desk, campaign } = of;
  const [opened, setOpened] = useState<Opened>(null);
  const box = useRef<HTMLDivElement>(null);
  const answer = answerIn(call, campaign);
  const detail = detailIn(call, campaign);
  const close = () => {
    box.current!.focus({ preventScroll: true });
    setOpened(null);
  };
  return (
    <div ref={box} tabIndex={-1} className="flex flex-col gap-3 outline-none">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">{children}<Choices {...of} opened={opened} onOpen={setOpened} className="flex-wrap gap-2 sm:gap-4" button="px-4.5 font-normal" /></div>
      <Follow {...of} opened={opened ?? (answer?.outcome === 'declined' && !answer.reason ? 'declined' : null)} onDone={close} />
      {children === undefined && detail !== '' && <p className="text-sm text-muted-foreground">{detail}</p>}
      <Lost call={call} desk={desk} of={campaign} />
    </div>
  );
}
