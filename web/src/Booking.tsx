// 约下次联系：哪天、几点、什么事。答复里约的带着活动，客户资料旁边约的不带，填的是同一张表。
import { useState, type ComponentProps, type FormEvent, type ReactElement } from 'react';
import { addDays } from '../../src/dates.ts';
import { Button } from '#ui/button';
import { InputGroup, InputGroupAddon, InputGroupInput } from '#ui/input-group';
import { Popover, PopoverContent, PopoverTrigger } from '#ui/popover';
import { ToggleGroup, ToggleGroupItem } from '#ui/toggle-group';
import type { Booking } from './call.ts';
import { weekdayOf } from './format.ts';

export const SOON = [[1, '明天'], [3, '3 天后'], [7, '一周后']] as const;

/** 点开填表，约好了就收起来；没有约成的留着填过的，写明原因。initial 是先填上的，改约时用。 */
export function Book({ trigger, label, asOf, initial, onBook, ...position }: {
  trigger: ReactElement; label: string; asOf: string; initial: Partial<Booking>; onBook: (booking: Booking) => Promise<string | null>;
} & Pick<ComponentProps<typeof PopoverContent>, 'side' | 'align'>) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={trigger} />
      <PopoverContent sideOffset={10} aria-label={label} className="w-96 max-w-[calc(100vw-2rem)] rounded-none border border-rule p-3 shadow-none ring-0" {...position}>
        <BookingForm asOf={asOf} initial={initial} onBook={onBook} onDone={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

function BookingForm({ asOf, initial, onBook, onDone }: { asOf: string; initial: Partial<Booking>; onBook: (booking: Booking) => Promise<string | null>; onDone: () => void }) {
  const [{ date, time, reason }, setBooking] = useState<Booking>({ date: '', time: '', reason: '', ...initial });
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const fill = (part: Partial<Booking>) => setBooking((b) => ({ ...b, ...part }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || reason.trim() === '') return;
    setSaving(true);
    const refused = await onBook({ date, time, reason: reason.trim() });
    setProblem(refused);
    setSaving(false);
    if (refused === null) onDone();
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-2.5">
      <ToggleGroup variant="answer" value={[date]} onValueChange={([picked]) => { if (picked) fill({ date: picked as string }); }} aria-label="哪天" className="grid w-full grid-cols-3">
        {SOON.map(([days, name]) => {
          const day = addDays(asOf, days);
          return <ToggleGroupItem key={days} value={day} className="rounded-full">{name}<span className="text-xs opacity-65">{weekdayOf(day)}</span></ToggleGroupItem>;
        })}
      </ToggleGroup>
      <div className="grid grid-cols-[minmax(0,1fr)_8.5rem] gap-2.5">
        <InputGroup className="h-11 rounded-full border-rule bg-card dark:bg-card"><InputGroupInput type="date" aria-label="日期" value={date} min={asOf} max="9999-12-31" onChange={(e) => fill({ date: e.target.value })} required className="h-full pl-4" />{date >= asOf && <InputGroupAddon align="inline-end" className="pr-4 pl-0">{weekdayOf(date)}</InputGroupAddon>}</InputGroup>
        <InputGroup className="h-11 rounded-full border-rule bg-card dark:bg-card"><InputGroupInput type="time" aria-label="时间，可以不填" value={time} onChange={(e) => fill({ time: e.target.value })} className="h-full pl-4" /></InputGroup>
      </div>
      <InputGroup className="h-13 rounded-full border-rule bg-card dark:bg-card">
        <InputGroupInput aria-label="事由" placeholder="事由" value={reason} onChange={(e) => fill({ reason: e.target.value })} required maxLength={500} autoComplete="off" aria-invalid={problem !== null} aria-describedby="not-booked" className="h-full pl-4 text-base md:text-base" />
        <InputGroupAddon align="inline-end" className="py-0 pr-1"><Button type="submit" size="pill" aria-disabled={saving}>约好</Button></InputGroupAddon>
      </InputGroup>
      {problem !== null && <p id="not-booked" role="alert" className="px-3 pb-1 text-destructive">{problem}</p>}
    </form>
  );
}
