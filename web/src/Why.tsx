// 为什么适合：权益，离门槛多远，点开看逐条件的证据。
import { useEffect, useId, useRef, useState } from 'react';
import type { Condition, RecommendedItem } from '../../src/api.ts';
import { Button } from '#ui/button';
import { Evidence } from './Evidence.tsx';
import { gaugeOf, labelsOf, type Gauge, type Label } from './gauge.ts';

const NAME = 'w-13 shrink-0 text-[0.8125rem] leading-5 text-muted-foreground';

/** 客户自己约的、这次放过的，不说成满足。 */
function restText(rest: Condition[], name: string): string {
  const waived = rest.filter((c) => c.waived).length, unmet = rest.filter((c) => c.status !== 'met' && !c.waived).length;
  const met = rest.length - waived - unmet;
  if (waived + unmet === 0) return `${name} ${met} 条都满足`;
  return [`${name} ${rest.length} 条`, ...(waived > 0 ? [`${waived} 条是客户自己约的`] : []), ...(unmet > 0 ? [`${unmet} 条不满足`] : [])].join('，');
}

/** benefit 是要不要写权益：正在念活动原文的，已经有了。 */
export function Why({ item: { benefit: text, conditions }, benefit }: { item: RecommendedItem; benefit: boolean }) {
  const [open, setOpen] = useState(false);
  const details = useId();
  const box = useRef<HTMLDivElement>(null);
  /** 刚点开的，不要压在贴着底边的那一块下面。 */
  useEffect(() => { if (open) box.current!.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }, [open]);
  const own = conditions.filter((c) => c.layer === 'eligibility');
  const lead = own.find((c) => gaugeOf(c) !== null) ?? own.find((c) => c.status === 'met');
  const gauge = lead && gaugeOf(lead);
  const rest = conditions.filter((c) => c !== lead);
  return (
    <div className="@container flex flex-col gap-3 pt-6.5 pb-5">
      {benefit && <p className="flex items-baseline gap-x-6 text-[0.9375rem] leading-6"><span className={NAME}>权益</span>{text}</p>}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <p className={NAME}>符合条件</p>
        {gauge ? <Ruler gauge={gauge} /> : <p className="flex-[1_1_16rem] text-[0.9375rem] leading-6">{lead && lead.text}</p>}
        {rest.length > 0 && <Button variant="line" size="pill" className="px-4.5 text-sm font-normal @max-[32rem]:w-full aria-expanded:bg-muted" aria-expanded={open} aria-controls={details} onClick={() => setOpen(!open)}>{restText(rest, lead ? '另外' : '一共')}</Button>}
      </div>
      <div ref={box} id={details} hidden={!open} className="scroll-mt-28 lg:scroll-mb-80">{open && <Evidence conditions={conditions} />}</div>
    </div>
  );
}

const placed = ({ at, side }: Label) => (side === 'left' ? { left: `${at}%` } : { right: `${100 - at}%` });
/** 一把尺子：细线是门槛，粗的到这位客户那里。窄的地方两个名字一个在上一个在下。 */
function Ruler({ gauge }: { gauge: Gauge }) {
  const { ticks, fill, gate, value } = labelsOf(gauge);
  return (
    <div className="@container flex-[1_1_20rem]">
      <div className="relative h-11 text-[0.8125rem] leading-5 whitespace-nowrap @max-[28rem]:h-16">
        <span className="absolute top-0 text-muted-foreground" style={placed(gate)}>{gauge.gate}</span><span className="sr-only">，</span>
        <b className="absolute top-0 font-medium @max-[28rem]:top-11" style={placed(value)}>{gauge.shown}</b>
        <i aria-hidden="true" className="absolute inset-x-0 top-8 h-px bg-rule" />
        <i aria-hidden="true" className="absolute top-7 left-0 h-2.25 origin-left animate-in bg-foreground duration-500 fade-in zoom-in-x-0" style={{ width: `${fill}%` }} />
        {ticks.map((at) => <i key={at} aria-hidden="true" className="absolute top-5 h-6 w-px bg-foreground" style={{ left: `${at}%` }} />)}
      </div>
    </div>
  );
}
