// 改了以后每个客群、每个活动动了多少人，一样一行。改口径和复核都用。
import { count } from './parts.tsx';

/** label 是客群还是活动的名称，what 是“客群，原来 10,583”。before 是空的就是新加的。 */
export type HitRow = { name: string; label: string; what: string; before: number | null; after: number; added: number; removed: number };

const GRID = 'grid grid-cols-[minmax(0,1fr)_4.25rem_4.75rem] items-center gap-x-3 @md:grid-cols-[10rem_minmax(3.75rem,1fr)_4.5rem_5rem] @md:gap-x-5';

/** 条的意思：少了的画空框，多了的画浅色。 */
export const legendOf = (rows: HitRow[]): string => [
  rows.some((r) => r.removed > 0) && '实心是留下的，空框是少掉的', rows.some((r) => r.added > 0) && '浅色是多出来的',
].filter(Boolean).join('，');

export const HitHead = ({ title, legend }: { title: string; legend: string }) => (
  <div className={`${GRID} border-b border-foreground pb-2 text-[0.8125rem] leading-5 text-muted-foreground`}>
    <h2 className="font-medium">{title}</h2><span className="order-last col-span-full @md:order-none @md:col-span-1">{legend}</span><span className="text-right">改后</span><span className="text-right">差</span>
  </div>
);

export function Hit({ label, what, before, after, added, removed }: HitRow) {
  const kept = (before ?? 0) - removed;
  const all = Math.max(1, kept + removed + added);
  const bar = [[kept, 'bg-foreground'], [removed, 'border border-foreground'], [added, 'bg-rule']] as const;
  const diff = [added > 0 && `多 ${count(added)}`, removed > 0 && `少 ${count(removed)}`].filter((x) => x !== false);
  return (
    <li className={`${GRID} min-h-12.5 gap-y-2 border-b py-[3px] @max-md:pt-2 @max-md:pb-3.5`}>
      <div className="text-[0.9375rem] leading-5.5">{label}<span className="block text-[0.8125rem] leading-5 text-muted-foreground">{what}</span></div>
      <div role="img" aria-label={`${label}${before === null ? '新加' : `从 ${count(before)}`}，变成 ${count(after)}`} className="order-last col-span-full flex h-3.5 @md:order-none @md:col-span-1">
        {bar.map(([n, look]) => n > 0 && <span key={look} style={{ width: `${(100 * n) / all}%` }} className={`h-full ${look}`} />)}
      </div>
      <span className="text-right text-lg leading-7 font-medium">{count(after)}</span>
      <span className="text-right text-[0.9375rem] leading-6">{diff.length === 0 ? '不变' : diff.map((text) => <span key={text} className="block">{text}</span>)}</span>
    </li>
  );
}
