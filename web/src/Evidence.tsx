import { CalendarCheck, Check, CircleHelp, X } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Candidacy, Condition } from '../../src/api.ts';

const STATUS = { met: [Check, '满足'], not_met: [X, '不满足'], no_data: [CircleHelp, '没有数据'] } as const;

/** 一条：要求什么，这位客户实际怎样，出处。没有满足、但是客户自己约的，不算不满足。窄的地方分成两行。 */
function Line({ text, shown, status, waived = false, children }: Pick<Condition, 'text' | 'shown' | 'status'> & { waived?: boolean | undefined; children?: ReactNode }) {
  const [Icon, name] = waived ? [CalendarCheck, '客户自己约的，这次放过'] as const : STATUS[status];
  const tone = status === 'met' || waived ? '' : 'text-destructive';
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1 py-3 @xl:grid-cols-[auto_minmax(0,1fr)_auto_8.5rem]">
      <Icon aria-label={name} className={`size-4 translate-y-0.5 ${tone}`} />
      <span className="text-muted-foreground">{text}</span>
      <span className="col-start-2 flex flex-wrap items-baseline justify-between gap-x-3 @xl:contents">
        <b className={`font-medium ${tone}`}>{shown === text ? '' : shown ?? name}</b>
        {children}
      </span>
    </li>
  );
}
const NOTE = 'ml-auto text-right text-xs text-muted-foreground';

/** 逐条件。出处是活动自己的哪条规则，或者哪条策略，文件和章节在悬停提示里。 */
export const Evidence = ({ conditions, children }: { conditions: Condition[]; children?: ReactNode }) => (
  <ul className="@container divide-y divide-border/70 rounded-3xl bg-muted/50 px-5 text-sm">
    {children}
    {conditions.map(({ id, layer, source, waived, ...rest }) => (
      <Line key={id} {...rest} waived={waived}>{waived ? <small className={`${NOTE} font-medium text-foreground`}>客户自己约的</small> : <small title={source} className={NOTE}>{layer === 'eligibility' ? `规则 ${id.replace(/\.\d+$/, '')}` : source.replace(/^\S+ /, '')}</small>}</Line>
    ))}
  </ul>
);

/** 规则管不到、由程序核对的几条，放在 Evidence 里面。 */
export const Checks = ({ checks }: { checks: Candidacy['checks'] }) => checks.map((check) => <Line key={check.text} {...check} />);
