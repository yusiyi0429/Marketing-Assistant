// 这笔钱能放到哪一天：一款一行画在时间轴上，赶得上的在上面，期限长的在前；没有期限的合成一行；不合适的在最下面，写着为什么。
// 不排名、不标推荐。点产品名，看必须照念的、正在做的活动，记客户对活动怎么说。
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { RotateCw } from 'lucide-react';
import { INQUIRY_ANSWERS, type FitProduct, type FoundProducts, type ProductCampaign, type UnfitProduct } from '../../src/api.ts';
import { daysBetween } from '../../src/dates.ts';
import { Button } from '#ui/button';
import { Skeleton } from '#ui/skeleton';
import { Answers, Lost } from './Answers.tsx';
import { campaignsOn, lostIn, type Call, type Desk, type Search } from './call.ts';
import { dayOf, nearDayOf } from './format.ts';
import { levelText, productText } from './needs.ts';
import { scaleOf, type Scale } from './scale.ts';

/** 不合适的先写几款。 */
export const UNFIT_FIRST = 4;

/** 宽的地方三栏：名字，时间轴，到期日和两个按钮。窄的地方时间轴排在下面，按钮不用横着滚就点得到。 */
const COLUMNS = 'grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 @min-[52rem]:grid-cols-[13rem_minmax(0,1fr)_15.625rem]';
const AXIS = 'relative col-span-2 min-w-0 @min-[52rem]:col-span-1 @min-[52rem]:col-start-2 @min-[52rem]:row-start-1';
const SLIDE = 'absolute transition-[left,width] duration-320 ease-out';

/** 时间轴上的几处：钱哪天能动用，哪天要用。没有说哪天要用的没有线。 */
type Timeline = { asOf: string; scale: Scale; from: number; line: { at: number; day: string } | null };
function timelineOf({ as_of: asOf, needs: { available_on: on, needed_by: by }, products }: FoundProducts): Timeline {
  const days = (date: string) => daysBetween(asOf, date);
  const scale = scaleOf(Math.max(0, ...products.flatMap((p) => (p.ends_on === null ? [] : [days(p.ends_on)]))), by === null ? null : days(by));
  return { asOf, scale, from: scale.at(days(on)), line: by === null ? null : { at: scale.at(days(by)), day: nearDayOf(asOf, by) } };
}
/** 从钱能动用的那天，到到期那天。 */
const spanTo = ({ asOf, scale, from }: Timeline, endsOn: string): CSSProperties => ({ left: `${from}%`, width: `${Math.max(0, scale.at(daysBetween(asOf, endsOn)) - from)}%` });

export function Products({ call, search: { found, progress }, desk, picked, onPick, all }: {
  call: Call; search: Search; desk: Desk; picked: string | null; onPick: (product: string | null) => void; /** 不合适的全写出来。 */ all: boolean;
}) {
  const finding = progress === 'finding';
  const box = useRef<HTMLElement>(null);
  /** 按了就没有了的按钮，焦点留在这里，不掉回页面开头。 */
  const stay = () => box.current!.focus({ preventScroll: true });
  return (
    <section ref={box} tabIndex={-1} aria-label="这笔钱能放到哪一天" aria-busy={finding} className="@container outline-none [&_button]:scroll-mt-28 [&_button]:scroll-mb-36">
      {typeof progress === 'object' ? (
        <p role="alert" className="flex flex-wrap items-center gap-3 border-t border-foreground py-4 text-sm text-destructive">{progress.error}<Button variant="line" size="pill" onClick={() => { stay(); void desk.refind(); }}><RotateCw data-icon="inline-start" />重试</Button></p>
      ) : found === null ? (
        <div role="status" aria-label="正在找" className="flex flex-col gap-3 border-t border-foreground pt-4">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-10 rounded-none" />)}</div>
      ) : (
        <div className={`transition-opacity duration-300 ${finding ? 'opacity-50' : ''}`}>
          <p role="status" className="sr-only">{finding ? '' : `${found.products.length} 款合适的产品`}</p>
          <Found call={call} desk={desk} found={found} picked={picked} onPick={onPick} all={all} onRelax={(need) => { stay(); void desk.fill({ [need]: null }); }} />
        </div>
      )}
    </section>
  );
}

function Found({ call, desk, found, picked, onPick, all, onRelax }: { call: Call; desk: Desk; found: FoundProducts; picked: string | null; onPick: (product: string | null) => void; all: boolean; onRelax: (need: Relaxable) => void }) {
  const { products, unfit } = found;
  const [freeOpen, setFreeOpen] = useState(false);
  const line = timelineOf(found);
  const fixed = products.filter((p) => p.ends_on !== null).sort((a, b) => b.term_days! - a.term_days!);
  const free = products.filter((p) => p.ends_on === null);
  const row = (product: FitProduct) => <Product key={product.name} call={call} desk={desk} product={product} line={line} open={picked === product.name} onToggle={() => onPick(picked === product.name ? null : product.name)} />;
  // 有日子可画的在前，照服务给的从早到晚
  const missed = [...unfit.filter((p) => endOf(p) !== undefined), ...unfit.filter((p) => endOf(p) === undefined)];
  return (
    <>
      <div className={`${COLUMNS} border-b border-foreground pb-2.5`}>
        <h2 className="text-[0.8125rem] leading-5 font-medium text-muted-foreground @max-[52rem]:col-span-2 @min-[52rem]:pt-7">{line.line === null ? '合适的' : '赶得上的'} {products.length} 款</h2>
        <div className={`${AXIS} h-12`}>
          {line.line && <p className={`${SLIDE} top-0 bg-brand px-2.5 text-[0.8125rem] leading-6 font-medium whitespace-nowrap text-brand-foreground`} style={{ left: `${line.line.at}%`, translate: `-${line.line.at}%` }}>{line.line.day}要用</p>}
          {line.scale.ticks.map(({ name, at }) => <span key={name} aria-hidden="true" className={`${SLIDE} top-7 text-[0.8125rem] leading-5 whitespace-nowrap text-muted-foreground`} style={{ left: `${at}%`, translate: `-${at === 0 || at === 100 ? at : 50}%` }}>{name}</span>)}
        </div>
      </div>
      {products.length === 0 ? <None found={found} onRelax={onRelax} /> : (
        <ul className="border-b border-foreground">
          {fixed.map(row)}
          {free.length > 0 && (
            <li className={`${COLUMNS} items-center border-t first:border-t-0 @max-[52rem]:pt-1.5`}>
              <span className="leading-6">随时能取</span>
              <Axis line={line} className="@max-[52rem]:mt-1.5 @max-[52rem]:mb-3 @max-[52rem]:h-3 @min-[52rem]:h-13"><i className={`${SLIDE} right-0 top-1/2 -mt-1.5 h-3 bg-[repeating-linear-gradient(90deg,var(--foreground)_0_2px,transparent_2px_10px)]`} style={{ left: `${line.from}%` }} /></Axis>
              <div className="col-start-2 row-start-1 @min-[52rem]:col-start-3"><Button variant="line" size="pill" className="px-4.5 font-normal" aria-expanded={freeOpen} onClick={() => setFreeOpen(!freeOpen)}>{kindsOf(free)}，{free.length} 款</Button></div>
            </li>
          )}
          {freeOpen && free.map(row)}
        </ul>
      )}
      {missed.length > 0 && <>
        <div className={COLUMNS}>
          <h2 className="pt-3.5 pb-0.5 text-[0.8125rem] leading-5 font-medium text-muted-foreground @max-[52rem]:col-span-2">这次不合适的 {missed.length} 款</h2>
          <Axis line={line} className="@max-[52rem]:hidden" />
        </div>
        <ul>{missed.slice(0, all ? undefined : UNFIT_FIRST).map((p) => <Missed key={p.name} product={p} line={line} />)}</ul>
      </>}
    </>
  );
}

/** 一行里的时间轴。要用的那天一行接一行，连成一条线。旁边的字都写着，读屏不用念图。 */
const Axis = ({ line: { line }, className = '', children }: { line: Timeline; className?: string; children?: ReactNode }) => (
  <div aria-hidden="true" className={`${AXIS} self-stretch ${className}`}>
    {children}
    {line && <i className={`${SLIDE} top-0 -bottom-px -ml-px w-0.5 bg-brand`} style={{ left: `${line.at}%` }} />}
  </div>
);

/** 没有期限的是哪几种：活期不分级，基金分级。 */
const kindsOf = (free: FitProduct[]) => [...(free.some((p) => p.risk_level === null) ? ['活期'] : []), ...(free.some((p) => p.risk_level !== null) ? ['基金'] : [])].join('和');

function Product({ call, desk, product, line, open, onToggle }: { call: Call; desk: Desk; product: FitProduct; line: Timeline; open: boolean; onToggle: () => void }) {
  const { name, ends_on: endsOn } = product;
  const campaigns = campaignsOn(call, product);
  const answer = call.inquiries[name];
  const details = `about-${name}`;
  return (
    <li className={`${COLUMNS} items-center border-t first:border-t-0 @max-[52rem]:pt-1.5`}>
      <button type="button" aria-expanded={open} aria-controls={details} onClick={onToggle} className={`group/name flex min-h-11 flex-col items-start justify-center py-1 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/40 ${endsOn === null ? '@min-[52rem]:pl-6' : ''}`}>
        <span className="leading-6 decoration-rule underline-offset-4 group-hover/name:underline group-aria-expanded/name:underline">{name}{product.risk_level !== null && <span className="ml-3.25 inline-block text-[0.8125rem] leading-5 text-muted-foreground">{levelText(product)}</span>}</span>
        {campaigns.map((c) => <span key={c.campaign} className={`text-[0.8125rem] leading-5 ${lostIn(call, c.campaign) ? 'text-destructive' : 'text-muted-foreground'}`}>{c.label}</span>)}
      </button>
      <Axis line={line} className="@max-[52rem]:row-start-3 @max-[52rem]:mb-3 @max-[52rem]:h-3 @min-[52rem]:min-h-13">{endsOn !== null && <i className={`${SLIDE} top-1/2 -mt-1.5 h-3 bg-foreground`} style={spanTo(line, endsOn)} />}</Axis>
      <div className="items-center gap-2 @max-[52rem]:contents @min-[52rem]:flex">
        <span className="flex-1 text-sm leading-5 break-keep @max-[52rem]:row-start-2 @max-[52rem]:pb-2">{endsOn === null ? '随时能取' : endsText(line.asOf, endsOn)}</span>
        <div role="group" aria-label={`${name}，客户怎么说`} className="flex gap-2 @max-[52rem]:col-start-2 @max-[52rem]:row-start-1">
          {(['wanted', 'thinking'] as const).map((key) => <Button key={key} variant="line" size="pill" className="px-4 text-sm font-normal" aria-pressed={answer === key} onClick={() => { if (answer !== key) void desk.inquire(name, key); }}>{INQUIRY_ANSWERS[key]}</Button>)}
        </div>
      </div>
      {lostIn(call, name) && <>
        <Axis line={line} className="@max-[52rem]:hidden @min-[52rem]:row-start-2" />
        <div className="col-span-full pb-3 @min-[52rem]:col-span-1 @min-[52rem]:col-start-3 [&>p]:justify-start"><Lost call={call} desk={desk} of={name} /></div>
      </>}
      <div id={details} hidden={!open} className="col-span-full pb-5 @min-[52rem]:pl-58">{open && <About call={call} desk={desk} product={product} campaigns={campaigns} />}</div>
    </li>
  );
}

/** 哪天到期。写不下的只在年份后面换行。 */
const endsText = (asOf: string, date: string) => `${nearDayOf(asOf, date).replace(/(?<!年) /g, '\xa0')}到期`;

/** 新长出来的，整个看得见。比半个窗口还高的，从头看起。不返回 scrollIntoView 给的 Promise，React 会当成清理函数。 */
function reveal(grown: Element) {
  grown.scrollIntoView({ block: grown.clientHeight > innerHeight / 2 ? 'start' : 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

/** 点开的一款：期限、起购、等级写全，必须照念的，正在做的活动。 */
function About({ call, desk, product, campaigns }: { call: Call; desk: Desk; product: FitProduct; campaigns: ProductCampaign[] }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => reveal(box.current!), []);
  return (
    <div ref={box} className="flex max-w-2xl scroll-mt-28 scroll-mb-36 animate-in flex-col gap-4 duration-300 fade-in">
      <p className="text-sm leading-5.5 text-muted-foreground">{product.class}，{productText(product)}</p>
      {product.disclosure !== null && <Must text={product.disclosure} />}
      {campaigns.map((c) => <Campaign key={c.campaign} call={call} desk={desk} campaign={c} known={product.disclosure} />)}
    </div>
  );
}
const Must = ({ text }: { text: string }) => <p className="leading-6"><span className="block text-[0.8125rem] leading-5 font-medium">必须照念</span>{text}</p>;

/** 这一款正在做的活动。披露语和产品的一字不差时，上面已经有了，不用写两遍。 */
function Campaign({ call, desk, campaign: { campaign, label, benefit, disclosure, valid_to: until }, known }: { call: Call; desk: Desk; campaign: ProductCampaign; known: string | null }) {
  const box = useRef<HTMLElement>(null);
  const outcome = call.answers[campaign]?.outcome;
  // 婉拒的原因、约在哪天，是点了以后才在下面长出来的，要看得见。展开时已经有的不用管
  const seen = useRef(outcome);
  useEffect(() => {
    if (seen.current !== outcome) reveal(box.current!);
    seen.current = outcome;
  }, [outcome]);
  return (
    <section ref={box} aria-label={label} className="flex scroll-mt-28 scroll-mb-36 flex-col gap-4 border-t pt-4">
      <div>
        <h3 className="flex flex-wrap items-baseline gap-x-3.5 leading-6 font-medium">{label}<span className="text-[0.8125rem] font-normal text-muted-foreground">{dayOf(until)}截止</span></h3>
        <p className="mt-1 leading-6">{benefit}</p>
      </div>
      {disclosure !== null && disclosure !== known && <Must text={disclosure} />}
      <Answers call={call} desk={desk} campaign={campaign} label={label} />
    </section>
  );
}

/** 赶不上用钱的，哪天到期。别的原因是空的。 */
const endOf = ({ reasons }: UnfitProduct): string | undefined => reasons.find((r) => r.ends_on !== undefined)?.ends_on;
/** 不合适的一款。赶不上的画出来写哪天到期，别的写原因。 */
function Missed({ product, line }: { product: UnfitProduct; line: Timeline }) {
  const end = endOf(product);
  return (
    <li className={`${COLUMNS} items-center text-muted-foreground @max-[52rem]:border-t @max-[52rem]:py-2 @min-[52rem]:min-h-8.5`}>
      <span className="text-sm leading-5.5">{product.name}</span>
      <Axis line={line} className={`@max-[52rem]:h-1.5 @max-[52rem]:mt-1.5 ${end === undefined ? '@max-[52rem]:hidden' : ''}`}>{end !== undefined && <i className={`${SLIDE} top-1/2 -mt-0.75 h-1.5 bg-rule`} style={spanTo(line, end)} />}</Axis>
      <span className="col-start-2 row-start-1 text-[0.8125rem] leading-5 text-balance @max-[52rem]:max-w-52 @max-[52rem]:text-right @min-[52rem]:col-start-3">{product.reasons.map((r) => (r.ends_on === undefined ? r.text : endsText(line.asOf, r.ends_on))).join('，')}</span>
    </li>
  );
}

const RELAX = { amount: '不看金额', needed_in: '不看多久要用', fluctuation: '不看波动' } as const;
type Relaxable = keyof typeof RELAX;
/** 一款都没有。放宽哪一样会多出哪几款，点一下就不看那一样了。 */
const None = ({ found: { relax }, onRelax }: { found: FoundProducts; onRelax: (need: Relaxable) => void }) => (
  <div className="flex flex-col items-start gap-2 border-b border-foreground py-5">
    <p className="pb-1 font-heading text-xl">没有合适的产品</p>
    {relax.map(({ need, adds }) => <Button key={need} variant="line" size="pill" className="h-auto min-h-11 max-w-full px-4.5 py-2 text-left font-normal whitespace-normal" onClick={() => onRelax(need)}>{RELAX[need]}，多出 {adds.length} 款：{adds.join('、')}</Button>)}
  </div>
);
