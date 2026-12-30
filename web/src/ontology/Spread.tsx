// 分布：每一档有多少位客户，或者多少条记录。口径里的线画在两档之间，写明线的哪一边、有多少。
import { Fragment } from 'react';
import { ArrowDown, ArrowUp, ChevronRight } from 'lucide-react';
import type { Spread } from '../../../src/api.ts';
import { count } from './parts.tsx';

/** 怎么算出来的，一步一步。 */
export const Steps = ({ steps }: { steps: string[] }) => (
  <ol className="flex flex-wrap items-center gap-1.5">
    {steps.map((step, i) => <li key={i} className="flex items-center gap-1.5">{i > 0 && <ChevronRight className="size-4 text-muted-foreground" />}<span className="inline-flex min-h-9 items-center rounded-full bg-muted px-3.5 py-1 text-sm font-medium">{step}</span></li>)}
  </ol>
);

const share = (part: number, total: number) => `${(total === 0 ? 0 : (100 * part) / total).toFixed(1)}%`;

export function Chart({ spread: { bins, cuts, missing, total, oldest }, what }: { spread: Spread; what: string }) {
  const most = Math.max(1, ...bins.map((b) => b.count));
  /** 没有值的不画条，它不在哪一档里，画了会把别的压扁。 */
  const row = (label: string, n: number, bar: boolean) => (
    <li className="group/bar col-span-2 grid h-9 grid-cols-subgrid items-center text-sm">
      <span className="font-medium whitespace-nowrap">{label}</span>
      <span className="flex items-center pr-28">
        {bar && <span style={{ width: `${(100 * n) / most}%` }} className="mr-3 h-3.5 min-w-0.5 shrink-0 rounded-r-[4px] bg-foreground transition-[width] duration-500 ease-out" />}
        <span className="whitespace-nowrap text-muted-foreground">{count(n)}</span>
        <span className="ml-2 text-xs whitespace-nowrap text-muted-foreground opacity-0 transition-opacity group-hover/bar:opacity-100">{share(n, total)}</span>
      </span>
    </li>
  );
  return (
    <figure>
      <figcaption className="text-xs font-medium text-muted-foreground">{count(total)} {what}{oldest && ` · ${oldest}`}</figcaption>
      <ul className="mt-2 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4">
        {bins.map((b, i) => (
          <Fragment key={b.label}>
            {cuts.filter((c) => c.before === i).map((c) => {
              const Side = c.side === 'above' ? ArrowUp : ArrowDown;
              return (
                <li key={c.side + c.text} className="col-span-2 flex min-h-6 items-center gap-2.5 text-xs">
                  <span className="h-px min-w-8 flex-1 bg-[repeating-linear-gradient(to_right,var(--muted-foreground)_0_3px,transparent_3px_8px)]" />
                  <Side aria-label={c.side === 'above' ? '线以上' : '线以下'} className="size-3.5 shrink-0" /><span className="font-medium">{c.text}</span><span className="whitespace-nowrap text-muted-foreground">{count(c.count)}</span>
                </li>
              );
            })}
            {row(b.label, b.count, true)}
          </Fragment>
        ))}
        {missing > 0 && row('没有值', missing, false)}
      </ul>
    </figure>
  );
}
