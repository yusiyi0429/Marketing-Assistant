import { CalendarClock, Check, Minus, RotateCw, X } from 'lucide-react';
import { DECLINE_REASONS, OUTCOMES, type DeclineReason, type Outcome } from '../../src/api.ts';
import { Button } from '#ui/button';
import { ToggleGroup, ToggleGroupItem } from '#ui/toggle-group';
import { Book } from './Booking.tsx';
import { lostIn, type Answer, type Call, type Desk } from './call.ts';
import { whenOf } from './format.ts';

export const OUTCOME_ICONS = { accepted: Check, declined: X, callback: CalendarClock, not_mentioned: Minus } as const;

/**
 * 客户对一个活动的答复。点一下就记下，点错了再点别的；再点一次同一个不算取消。约时间要填哪天和什么事。
 * 答复的细节在按钮上面：婉拒可以再点一个原因，约了时间的写约在哪天。读和 Tab 走到的先后是按钮在前。
 */
export function Answers({ call, desk, campaign, label, onLinger }: { call: Call; desk: Desk; campaign: string; label: string; onLinger: (lingering: boolean) => void }) {
  const { answers, booked, cards, unsaved } = call;
  const answer = answers[campaign];
  const lost = lostIn(call, campaign);
  const mine = booked?.campaign === campaign ? booked : null;
  const params = unsaved[campaign]?.attempt.params; // 没有约成的，填过的还在
  const item = (key: Outcome) => {
    const Icon = OUTCOME_ICONS[key];
    return <ToggleGroupItem key={key} value={key} className="rounded-full max-md:px-2 max-md:text-sm"><Icon className="max-md:hidden" />{OUTCOMES[key]}</ToggleGroupItem>;
  };
  const record = (to: Answer) => void desk.record(campaign, to);
  return (
    <div className="flex flex-col-reverse gap-3 bg-card px-4 pt-3 pb-4 md:px-6 md:pb-6">
      <ToggleGroup variant="answer" size="xl" value={answer === undefined ? [] : [answer.outcome]} onValueChange={([picked]) => { if (picked !== undefined && picked !== 'callback') record({ outcome: picked as Outcome }); }}
        aria-label={`${label}，客户的答复`} className="grid w-full grid-cols-4">
        {item('accepted')}{item('declined')}
        <Book trigger={item('callback')} label={`${label}，约时间`} side="top" align="end" asOf={cards.as_of}
          initial={params?.date ? { date: params.date as string, time: (params.time ?? '') as string, reason: params.reason as string } : mine ?? (booked && { date: booked.date, time: booked.time }) ?? {}}
          onBook={(booking) => desk.book(booking, campaign)} onOpen={onLinger} />
        {item('not_mentioned')}
      </ToggleGroup>
      {answer?.outcome === 'declined' && (
        <ToggleGroup value={answer.reason ? [answer.reason] : []} onValueChange={([picked]) => { if (picked !== undefined) { record({ outcome: 'declined', reason: picked as DeclineReason }); onLinger(false); } }} aria-label="婉拒的原因"
          onPointerEnter={() => onLinger(true)} onPointerLeave={() => onLinger(false)} onFocus={() => onLinger(true)} onBlur={() => onLinger(false)}
          className="w-full animate-in flex-wrap justify-center gap-1.5 duration-300 fade-in slide-in-from-bottom-2">
          {Object.entries(DECLINE_REASONS).map(([key, name]) => <ToggleGroupItem key={key} value={key} variant="outline" className="rounded-full border border-border aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground max-xl:h-8 max-xl:px-2.5 max-xl:text-xs">{name}</ToggleGroupItem>)}
        </ToggleGroup>
      )}
      {answer?.outcome === 'callback' && mine && <p className="animate-in text-center text-sm duration-300 fade-in"><b className="font-medium">{whenOf(mine)}</b><span className="ml-3 text-muted-foreground">{mine.reason}</span></p>}
      {lost && <p role="alert" className="flex flex-wrap items-center justify-center gap-3 text-sm text-destructive">{lost.answer}没有记下：{lost.reason}<Button variant="secondary" size="sm" onClick={() => void desk.retry(campaign)}><RotateCw data-icon="inline-start" />重试</Button></p>}
    </div>
  );
}
