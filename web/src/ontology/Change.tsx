// 发布里的改动。会动到人的一处一块：改了什么，动到哪些客群和活动，离开或者进来的是哪些人；不动到人的合成一张表。
import { useState, type ReactNode } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { CountChange, GateChange, ReleaseChange, ReleaseDetail } from '../../../src/api.ts';
import { Button } from '#ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '#ui/collapsible';
import { Textarea } from '#ui/textarea';
import { Diff } from './Diff.tsx';
import { inUnit, shortOf } from './gate.ts';
import { Hit, type HitRow } from './Hits.tsx';
import { count, FOCUS } from './parts.tsx';
import { bySubject, type Subject } from './review.ts';

export type Verdict = { verdict: 'passed' } | { verdict: 'returned'; reason: string };
/** next 是接下来该做的那一样，见 review.ts 的 nextOf。onReview 是空的就不能复核。 */
type Reviewing = { next: string | null; busy: string | null; onReview: ((change: string, verdict: Verdict) => void) | null };

export const SMALL = 'text-[0.8125rem] leading-5';

const Fold = ({ title, children }: { title: string; children: ReactNode }) => (
  <Collapsible className="min-w-0 has-data-panel-open:w-full">
    <CollapsibleTrigger className={`group/fold -mx-2 flex h-8 max-w-[calc(100%+1rem)] items-center gap-1.5 rounded-full px-2 text-muted-foreground transition-colors hover:text-foreground ${SMALL} ${FOCUS}`}>
      <span className="truncate">{title}</span><ChevronDown className="size-3.5 shrink-0 transition-transform duration-300 ease-spring group-data-panel-open/fold:rotate-180" />
    </CollapsibleTrigger>
    <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 data-ending-style:h-0 data-starting-style:h-0">{children}</CollapsibleContent>
  </Collapsible>
);

/** 通过和退回。退回要写原因。看过是谁、怎么说的，写在下面。 */
function Review({ change: { id, review }, size, next, busy, onReview }: { change: ReleaseChange; size: 'xl' | 'lg' } & Reviewing) {
  const [isReturning, setReturning] = useState(false);
  const [reason, setReason] = useState(review?.reason ?? '');
  const verdict = review?.verdict ?? null;
  const look = size === 'xl' ? 'min-w-28' : '';
  const pass = () => {
    setReturning(false);
    if (verdict !== 'passed') onReview!(id, { verdict: 'passed' });
  };
  return (
    <div>
      {onReview && (
        <div className="flex flex-wrap gap-2">
          <Button size={size} variant={verdict === 'passed' ? 'default' : next === id ? 'brand' : 'line'} className={`${look} shadow-none! ${verdict === null && next !== id ? 'border-foreground' : ''}`} disabled={busy !== null} onClick={pass}>{verdict === 'passed' ? '已通过' : '通过'}</Button>
          <Button size={size} variant={verdict === 'returned' ? 'default' : 'line'} className={`${look} font-normal`} aria-expanded={isReturning} disabled={busy !== null} onClick={() => setReturning(!isReturning)}>{verdict === 'returned' ? '已退回' : '退回'}</Button>
        </div>
      )}
      {onReview && isReturning && (
        <form className="mt-3 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); onReview(id, { verdict: 'returned', reason: reason.trim() }); setReturning(false); }}>
          <Textarea autoFocus aria-label="退回的原因" placeholder="原因" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} className="min-h-11 bg-card py-2.5" />
          <Button type="submit" size="pill" disabled={reason.trim() === '' || busy !== null}>退回</Button>
        </form>
      )}
      {review && !isReturning && <p className={`text-muted-foreground ${SMALL} ${onReview ? 'mt-2' : ''}`}>{review.by}{review.verdict === 'passed' ? '通过' : `退回：${review.reason}`}</p>}
    </div>
  );
}

const rowOf = (what: string, { label, before, after, added, removed }: Omit<CountChange, 'campaign' | 'added_examples' | 'removed_examples'> | NonNullable<ReleaseDetail['segments']>[number], name: string): HitRow =>
  ({ name, label, before, after, added, removed, what: before === null ? `${what}，新加` : `${what}，原来 ${count(before)}` });
/** 动到的客群和活动，客群在前。 */
const hitsOf = (moves: string[], { counts, segments }: ReleaseDetail): HitRow[] => [
  ...(segments ?? []).filter((s) => moves.includes(s.segment)).map((s) => rowOf('客群', s, s.segment)),
  ...(counts ?? []).filter((c) => moves.includes(c.campaign)).map((c) => rowOf('能联系', c, c.campaign)),
];

/** 动到的人数，下面点开是几个例子，不带客户号。children 是别的能点开的，和例子放在一行。 */
export function Moved({ names, detail, children }: { names: string[]; detail: ReleaseDetail; children?: ReactNode }) {
  const rows = hitsOf(names, detail);
  const told = (detail.counts ?? []).filter((c) => names.includes(c.campaign) && c.added_examples.length + c.removed_examples.length > 0);
  return (
    <>
      {rows.length > 0 && <ul className="@container border-t">{rows.map((r) => <Hit key={r.name} {...r} />)}</ul>}
      <div className="mt-1 flex flex-wrap gap-x-6">
        {told.length > 0 && (
          <Fold title="例子">
            <ul className="grid gap-x-8 gap-y-3 pt-1 pb-3 sm:grid-cols-2">{told.map((c) => <li key={c.campaign} className={SMALL}><b className="font-medium">{c.label}</b><Examples title="多出来的，原来是" texts={c.added_examples} /><Examples title="少掉的，现在是" texts={c.removed_examples} /></li>)}</ul>
          </Fold>
        )}
        {children}
      </div>
    </>
  );
}
const Examples = ({ title, texts }: { title: string; texts: string[] }) => texts.length > 0 && <><p className="mt-1 text-muted-foreground">{title}</p>{texts.map((text, i) => <p key={i}>{text}</p>)}</>;

/** 离开或者进来的人，照他们自己的数分档。三档以内横着排，宽窄就是人数；再多的一档一行。 */
function People({ gate: { people, ...gate } }: { gate: GateChange }) {
  if (people === null || people.count === 0) return null;
  const { side, count: all, bins } = people;
  const most = Math.max(...bins.map((b) => b.count));
  const nameOf = (b: { from: number; to: number }) => `${inUnit(b.from, gate)} 到 ${inUnit(b.to, gate)} ${shortOf(gate)}`;
  const isFlat = bins.length <= 3 && bins.every((b) => b.count / all > 0.22); // 太窄的写不下
  return (
    <div>
      <p className="text-[0.9375rem] leading-6 font-medium">{side === 'left' ? '去掉的' : '多出来的'} {count(all)} 人，各在哪一档</p>
      {isFlat ? <div className={`mt-2.5 flex gap-[3px] ${SMALL}`}>{bins.map((b) => <p key={b.from} style={{ flexGrow: b.count }} className="min-w-0 basis-0"><span className="block h-3 bg-rule" />{nameOf(b)}<br />{count(b.count)} 人</p>)}</div>
        : <ul className={`mt-2 grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 ${SMALL}`}>{bins.map((b) => <li key={b.from} className="col-span-3 grid grid-cols-subgrid items-center"><span>{nameOf(b)}</span><span className="h-2.5 bg-rule" style={{ width: `${(100 * b.count) / most}%` }} /><span className="text-right">{count(b.count)} 人</span></li>)}</ul>}
    </div>
  );
}

/** 会动到人的一处。没有算过人数的，只有改了什么。 */
export function Moving({ change, detail, ...reviewing }: { change: ReleaseChange; detail: ReleaseDetail } & Reviewing) {
  const { title, says, gate, moves, file, before, after } = change;
  const quoting = [...new Set(gate?.quotes.map((q) => q.label))];
  return (
    <article className="@container border-b py-3.5 last:border-b-0">
      <div className="grid gap-x-10 gap-y-4 @3xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0">
          <h3 className="text-[0.9375rem] leading-6 font-medium">{title}</h3>
          {gate ? <p className="mt-0.5 font-heading text-[clamp(1.25rem,5vw,1.5rem)] leading-[1.6] text-balance">{gate.phrase} <span className="whitespace-nowrap"><s className="text-muted-foreground">{inUnit(gate.before, gate)}</s> {inUnit(gate.after, gate)} {gate.unit}</span></p>
            : <ul className="mt-0.5 font-heading text-lg leading-7.5">{says.map((text, i) => <li key={i} className="wrap-anywhere">{text}</li>)}</ul>}
          <div className="mt-3"><Moved names={moves ?? []} detail={detail}><Fold title={file}><div className="px-2 py-2"><Diff before={before} after={after} /></div></Fold></Moved></div>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {gate && <People gate={gate} />}
          {gate && quoting.length > 0 && <div><p className="text-[0.9375rem] leading-6 font-medium">{quoting.length} 份活动文档还写着 {inUnit(gate.before, gate)} {gate.unit}</p><p className="mt-0.5 text-sm leading-5.5 text-muted-foreground">{quoting.join('、')}</p></div>}
          <div className="mt-auto"><Review change={change} size="xl" {...reviewing} /></div>
        </div>
      </div>
    </article>
  );
}

const COLUMNS = 'grid grid-cols-[minmax(0,1fr)_1.25rem] gap-x-4 @2xl:grid-cols-[minmax(0,30fr)_minmax(0,22fr)_minmax(0,46fr)_1.25rem]';

/** 一样一行，点开是改了什么和前后的原文，也可以单独通过、退回。 */
export const Table = ({ changes, ...reviewing }: { changes: ReleaseChange[] } & Reviewing) => (
  <div className="@container">
    <div className={`${COLUMNS} pt-2.5 pb-1.5 font-medium text-muted-foreground ${SMALL} @max-2xl:hidden`}><span>改动</span><span>种类</span><span>说明</span></div>
    <ul>{bySubject(changes).map((s) => <Line key={s.subject} {...s} {...reviewing} />)}</ul>
  </div>
);

function Line({ title, sorts, note, changes, ...reviewing }: Subject & Reviewing) {
  const returned = changes.some((c) => c.review?.verdict === 'returned');
  const passed = changes.every((c) => c.review?.verdict === 'passed');
  return (
    <li className="border-t">
      <Collapsible>
        <CollapsibleTrigger className={`group/line py-[7px] text-left text-[0.9375rem] leading-6 ${COLUMNS} w-full ${FOCUS}`}>
          <span>{title}{returned && <span className="ml-2 text-destructive">已退回</span>}</span>
          <span className="text-muted-foreground @max-2xl:order-last @max-2xl:col-span-2 @max-2xl:text-sm">{sorts}<span className="@2xl:hidden">{note && `，${note}`}</span></span>
          <span className="truncate text-muted-foreground @max-2xl:hidden">{note}</span>
          <span className="relative mt-1 size-4">{passed && <Check aria-label="已通过" className="absolute size-4 text-foreground transition-opacity group-hover/line:opacity-0 group-data-panel-open/line:opacity-0" />}<ChevronDown className={`absolute size-4 text-muted-foreground transition-[rotate,opacity] duration-300 ease-spring group-data-panel-open/line:rotate-180 ${passed ? 'opacity-0 group-hover/line:opacity-100 group-data-panel-open/line:opacity-100' : ''}`} /></span>
        </CollapsibleTrigger>
        <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 data-ending-style:h-0 data-starting-style:h-0">
          <div className="flex flex-col gap-6 pt-1 pb-5">
            {changes.map((c) => (
              <div key={c.id}>
                <ul className="text-sm leading-6">{c.says.map((text, i) => <li key={i} className="wrap-anywhere">{text}</li>)}</ul>
                <p className={`mt-2 mb-1.5 wrap-anywhere text-muted-foreground ${SMALL}`}>{c.file}</p>
                <div className="px-2"><Diff before={c.before} after={c.after} /></div>
                {(reviewing.onReview || c.review) && <div className="mt-3"><Review change={c} size="lg" {...reviewing} /></div>}
              </div>
            ))}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
}
