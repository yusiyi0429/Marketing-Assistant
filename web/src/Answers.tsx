import { CalendarClock, Check, Minus, X } from 'lucide-react';
import { OUTCOMES, type Outcome } from '../../src/api.ts';
import { ToggleGroup, ToggleGroupItem } from '#ui/toggle-group';

export const OUTCOME_ICONS = { accepted: Check, declined: X, callback: CalendarClock, not_mentioned: Minus } as const;

/** 客户的答复。点一下就记下，点错了再点别的；再点一次同一个不算取消。 */
export const Answers = ({ label, outcome, lost, onRecord }: { label: string; outcome: Outcome | undefined; lost: { outcome: string; reason: string } | null; onRecord: (outcome: Outcome) => void }) => (
  <div className="bg-card px-4 pt-3 pb-4 md:px-6 md:pb-6">
    {lost && <p role="alert" className="mb-3 text-center text-sm text-destructive">{lost.outcome}没有记下：{lost.reason}</p>}
    <ToggleGroup variant="answer" size="xl" value={outcome === undefined ? [] : [outcome]} onValueChange={([picked]) => { if (picked !== undefined) onRecord(picked as Outcome); }}
      aria-label={`${label}，客户的答复`} className="grid w-full grid-cols-4">
      {(Object.entries(OUTCOMES) as [Outcome, string][]).map(([key, name]) => {
        const Icon = OUTCOME_ICONS[key];
        return <ToggleGroupItem key={key} value={key} className="rounded-full max-md:px-2 max-md:text-sm"><Icon className="max-md:hidden" />{name}</ToggleGroupItem>;
      })}
    </ToggleGroup>
  </div>
);
