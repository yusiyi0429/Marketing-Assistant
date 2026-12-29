import { Check, CircleHelp, X } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Condition } from '../../src/api.ts';

const STATUS = { met: [Check, '满足'], not_met: [X, '不满足'], no_data: [CircleHelp, '没有数据'] } as const;

/** 逐条件：要求什么，这位客户实际怎样，出处是活动自己的哪条规则还是营销规则。文件和章节在悬停提示里。窄的地方分成两行。 */
export const Evidence = ({ conditions, children }: { conditions: Condition[]; children?: ReactNode }) => (
  <ul className="@container divide-y divide-border/70 rounded-3xl bg-muted/50 px-5 text-sm">
    {children}
    {conditions.map(({ id, layer, text, shown, status, source }) => {
      const [Icon, name] = STATUS[status];
      const tone = status === 'met' ? '' : 'text-destructive';
      return (
        <li key={id} className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1 py-3 @xl:grid-cols-[auto_minmax(0,1fr)_auto_8.5rem]">
          <Icon aria-label={name} className={`size-4 translate-y-0.5 ${tone}`} />
          <span className="text-muted-foreground">{text}</span>
          <span className="col-start-2 flex flex-wrap items-baseline justify-between gap-x-3 @xl:contents">
            <b className={`font-medium ${tone}`}>{shown === text ? '' : shown ?? name}</b>
            <small title={source} className="ml-auto text-right text-xs text-muted-foreground">{layer === 'eligibility' ? `规则 ${id.replace(/\.\d+$/, '')}` : source.replace(/^\S+ /, '')}</small>
          </span>
        </li>
      );
    })}
  </ul>
);
