// 合适的产品，照服务给的先后，不排名、不标推荐；后面收着没有列进来的和原因。点开一款，看必须照念的、正在做的活动，记客户怎么说。
import { useEffect, useRef, type ReactNode } from 'react';
import { ChevronDown, PackageOpen, RotateCw } from 'lucide-react';
import { INQUIRY_ANSWERS, type FitProduct, type FoundProducts, type InquiryAnswer, type ProductCampaign, type UnfitProduct } from '../../src/api.ts';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '#ui/accordion';
import { Badge } from '#ui/badge';
import { Button } from '#ui/button';
import { Card } from '#ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '#ui/collapsible';
import { Empty, EmptyContent, EmptyHeader, EmptyMedia, EmptyTitle } from '#ui/empty';
import { Skeleton } from '#ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '#ui/toggle-group';
import { ANSWER_ICONS, Answers, Lost, Mark } from './Answers.tsx';
import { campaignsOn, lostIn, type Call, type Desk, type Search } from './call.ts';
import { dayOf, fullDayOf } from './format.ts';
import { levelText, minimumText, termText } from './needs.ts';
import { Speech } from './Speech.tsx';

export function Products({ call, search: { found, progress }, desk, picked, onPick }: { call: Call; search: Search; desk: Desk; picked: string | null; onPick: (product: string | null) => void }) {
  const finding = progress === 'finding';
  const box = useRef<HTMLDivElement>(null);
  /** 按了就没有了的按钮，焦点留在这张卡上，不掉回页面开头。 */
  const stay = () => box.current!.focus({ preventScroll: true });
  return (
    <Card className="flex-1 gap-0 py-0 shadow-xl shadow-shade/5 md:min-h-96">
      {/* relative 是给只有读屏念的字定位用的，不然它们会把整页撑出滚动条 */}
      <div ref={box} tabIndex={-1} role="group" aria-label="产品" aria-busy={finding} className="@container relative flex min-h-0 flex-1 flex-col outline-none md:overflow-y-auto">
        {typeof progress === 'object' ? (
          <p role="alert" className="flex flex-wrap items-center gap-3 p-6 text-sm text-destructive md:px-7">{progress.error}<Button variant="secondary" size="sm" onClick={() => { stay(); void desk.refind(); }}><RotateCw data-icon="inline-start" />重试</Button></p>
        ) : found === null ? (
          <div role="status" aria-label="正在找" className="flex flex-col gap-3 p-6">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-12 rounded-3xl" />)}</div>
        ) : (
          <div className={`flex flex-1 flex-col transition-opacity duration-300 ${finding ? 'opacity-50' : ''}`}>
            <p role="status" className="sr-only">{finding ? '' : `${found.products.length} 款合适的产品`}</p>
            {found.products.length === 0 ? <None found={found} onRelax={(need) => { stay(); void desk.fill({ [need]: null }); }} /> : <Fit call={call} desk={desk} products={found.products} picked={picked} onPick={onPick} />}
            {found.unfit.length > 0 && <Unfit call={call} unfit={found.unfit} />}
          </div>
        )}
      </div>
    </Card>
  );
}

/** 点开的放完动画，整个看得见。比半个窗口还高的，从头看起。 */
const reveal = (opened: Element | null) =>
  opened?.scrollIntoView({ block: opened.clientHeight > innerHeight / 2 ? 'start' : 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });

const COLUMNS = '@2xl:grid-cols-[minmax(0,1fr)_4.5rem_8.5rem_5.5rem_3.5rem_1rem]';
/** 宽的地方一列一个，列名写在最上面；窄的地方排在名字下面，单看也看得懂。没有限制的（none）写得淡一些。 */
const Figure = ({ name, none, before = '', after = '', children }: { name: string; none: boolean; before?: string; after?: string; children: ReactNode }) => (
  <span className={`@2xl:text-right ${none ? 'text-muted-foreground' : ''}`}><span className="sr-only @2xl:not-sr-only @2xl:hidden">{name} </span>{before && <span className="@2xl:hidden">{before}</span>}{children}{after && <span className="@2xl:hidden">{after}</span>}</span>
);

function Fit({ call, desk, products, picked, onPick }: { call: Call; desk: Desk; products: FitProduct[]; picked: string | null; onPick: (product: string | null) => void }) {
  return (
    <>
      <p className={`z-10 grid shrink-0 items-end gap-x-4 border-b border-border/70 bg-card px-5 pt-5 pb-2.5 text-xs text-muted-foreground md:sticky md:top-0 md:px-7 ${COLUMNS}`}>
        <span>合适的产品 <b className="font-medium text-foreground">{products.length} 款</b></span>
        {['期限', '到期日', '起购金额', '风险等级'].map((name) => <span key={name} aria-hidden="true" className="text-right @max-2xl:hidden">{name}</span>)}
      </p>
      <Accordion value={picked === null ? [] : [picked]} onValueChange={([opened]) => onPick((opened ?? null) as string | null)} className="shrink-0 overflow-visible rounded-none border-0 p-2">
        {products.map((product) => <Product key={product.name} call={call} desk={desk} product={product} />)}
      </Accordion>
    </>
  );
}

function Product({ call, desk, product }: { call: Call; desk: Desk; product: FitProduct }) {
  const { name, class: kind, ends_on: endsOn, term_days: term, min_amount: min, disclosure } = product;
  const campaigns = campaignsOn(call, product);
  const answer = call.inquiries[name];
  return (
    <AccordionItem value={name} className="scroll-mt-12 scroll-mb-2 rounded-3xl not-last:border-b-0 data-open:bg-muted/40 max-md:scroll-mt-20">
      <AccordionTrigger className={`grid min-h-14 grid-cols-[minmax(0,1fr)_1rem] items-center gap-x-4 gap-y-1 rounded-3xl px-3 py-2.5 text-sm font-normal transition-colors hover:bg-muted/60 hover:no-underline focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:ring-inset md:px-5 **:data-[slot=accordion-trigger-icon]:col-start-2 **:data-[slot=accordion-trigger-icon]:row-start-1 @2xl:**:data-[slot=accordion-trigger-icon]:col-start-6 ${COLUMNS}`}>
        <span className="flex min-w-0 flex-col items-start gap-1">
          <span className="flex items-center gap-2"><b className="text-base font-medium">{name}</b><Mark answer={answer} failed={lostIn(call, name) !== null} /></span>
          <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">{kind}<span className="@2xl:hidden"><span className="sr-only">风险等级 </span>{levelText(product)}</span>{campaigns.map((c) => <CampaignBadge key={c.campaign} call={call} campaign={c} />)}</span>
        </span>
        <span className="col-span-2 flex flex-wrap gap-x-3 text-[0.8125rem] @2xl:contents @2xl:text-sm">
          <Figure name="期限" none={term === null} before={term === null ? '期限' : ''}>{termText(product)}</Figure>
          {endsOn === null ? <span className="@max-2xl:hidden" /> : <Figure name="到期日" none={false} after="到期">{fullDayOf(endsOn)}</Figure>}
          <Figure name="起购金额" none={min === null} before={min === null ? '起购' : ''} after={min === null ? '' : '起购'}>{minimumText(product)}</Figure>
          <span className="text-right @max-2xl:hidden"><Figure name="风险等级" none={product.risk_level === null}>{levelText(product)}</Figure></span>
        </span>
      </AccordionTrigger>
      <AccordionContent className="flex flex-col gap-4 [&_p:not(:last-child)]:mb-0" onAnimationEnd={(e) => { if (e.target === e.currentTarget) reveal(e.currentTarget.closest('[data-slot=accordion-item][data-open]')); }}>
        {disclosure !== null && <Speech text={disclosure} disclosures={[disclosure]} read={answer !== undefined} />}
        <Said call={call} desk={desk} product={name} answer={answer} />
        {campaigns.map((c) => <Campaign key={c.campaign} call={call} desk={desk} campaign={c} known={disclosure} />)}
      </AccordionContent>
    </AccordionItem>
  );
}

const CampaignBadge = ({ call, campaign: { campaign, label } }: { call: Call; campaign: ProductCampaign }) => {
  const outcome = call.answers[campaign]?.outcome;
  const Icon = outcome && ANSWER_ICONS[outcome];
  return <Badge variant={lostIn(call, campaign) ? 'destructive' : 'secondary'}>{Icon && <Icon data-icon="inline-start" />}{label}</Badge>;
};

/** 客户想不想买这一款。改了主意再点另一个。 */
const Said = ({ call, desk, product, answer }: { call: Call; desk: Desk; product: string; answer: InquiryAnswer | undefined }) => (
  <div className="flex flex-col gap-3">
    <ToggleGroup variant="answer" size="xl" value={answer === undefined ? [] : [answer]} onValueChange={([picked]) => { if (picked !== undefined) void desk.inquire(product, picked as InquiryAnswer); }}
      aria-label={`${product}，客户怎么说`} className="grid w-full grid-cols-2">
      {(['wanted', 'thinking'] as const).map((key) => {
        const Icon = ANSWER_ICONS[key];
        return <ToggleGroupItem key={key} value={key} className="rounded-full"><Icon />{INQUIRY_ANSWERS[key]}</ToggleGroupItem>;
      })}
    </ToggleGroup>
    <Lost call={call} desk={desk} of={product} />
  </div>
);

/** 这一款正在做的活动。披露语和产品的一字不差时，上面已经有了，不用念两遍。 */
function Campaign({ call, desk, campaign: { campaign, label, benefit, disclosure, valid_to: until }, known }: { call: Call; desk: Desk; campaign: ProductCampaign; known: string | null }) {
  const box = useRef<HTMLElement>(null);
  const outcome = call.answers[campaign]?.outcome;
  // 婉拒的原因、约在哪天，是点了以后才在下面长出来的，要看得见。展开时已经有的不用管，展开自己会滚
  const seen = useRef(outcome);
  useEffect(() => {
    if (seen.current !== outcome) reveal(box.current);
    seen.current = outcome;
  }, [outcome]);
  return (
    <section ref={box} aria-label={label} className="flex flex-col gap-4 rounded-3xl bg-card p-4 shadow-sm md:p-5">
      <div>
        <h4 className="flex flex-wrap items-baseline gap-x-3 font-medium">{label}<span className="text-xs font-normal text-muted-foreground">{dayOf(until)}截止</span></h4>
        <p className="mt-1.5 text-base">{benefit}</p>
      </div>
      {disclosure !== null && disclosure !== known && <Speech text={disclosure} disclosures={[disclosure]} read={outcome !== undefined} />}
      <Answers call={call} desk={desk} campaign={campaign} label={label} />
    </section>
  );
}

/** 没有列进来的，原因全写上。 */
const Unfit = ({ call, unfit }: { call: Call; unfit: UnfitProduct[] }) => (
  <Collapsible data-slot="unfit" className="mt-auto shrink-0 scroll-mt-11 border-t border-border/70 px-2 py-2 max-md:scroll-mt-20">
    <CollapsibleTrigger className="group/unfit flex min-h-12 w-full items-center justify-between gap-4 rounded-3xl px-3 text-left text-sm text-muted-foreground outline-none transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:ring-inset md:px-5">
      <span>没有列进来的 <b className="font-medium text-foreground">{unfit.length} 款</b></span><ChevronDown aria-hidden="true" className="size-4 transition-transform duration-300 ease-spring group-aria-expanded/unfit:rotate-180" />
    </CollapsibleTrigger>
    <CollapsibleContent onTransitionEnd={(e) => { if (e.target === e.currentTarget) reveal(e.currentTarget.closest('[data-slot=unfit][data-open]')); }} className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-300 data-ending-style:h-0 data-starting-style:h-0">
      <ul className="divide-y divide-border/70 px-3 pb-3 text-sm md:px-5">
        {unfit.map(({ name, class: kind, reasons }) => (
          <li key={name} className="grid gap-x-6 gap-y-1 py-3 @xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <span className="flex items-baseline gap-2"><span className="font-medium">{name}</span><span className="text-xs text-muted-foreground">{kind}</span><Mark answer={call.inquiries[name]} failed={lostIn(call, name) !== null} /></span>
            <ul className="text-muted-foreground">{reasons.map((r) => <li key={r.bar}>{r.text}</li>)}</ul>
          </li>
        ))}
      </ul>
    </CollapsibleContent>
  </Collapsible>
);

const RELAX = { amount: '不看金额', needed_in: '不看多久要用', fluctuation: '不看波动' } as const;
/** 一款都没有。放宽哪一样会多出哪几款，点一下就不看那一样了。 */
const None = ({ found: { relax }, onRelax }: { found: FoundProducts; onRelax: (need: keyof typeof RELAX) => void }) => (
  <Empty className="px-5 py-10">
    <EmptyHeader><EmptyMedia variant="icon" className="size-16 rounded-full [&_svg]:size-7"><PackageOpen /></EmptyMedia><EmptyTitle className="text-xl">没有合适的产品</EmptyTitle></EmptyHeader>
    {relax.length > 0 && (
      <EmptyContent className="max-w-lg gap-2">
        {relax.map(({ need, adds }) => (
          <Button key={need} variant="secondary" className="h-auto min-h-12 w-full flex-wrap justify-start gap-x-4 gap-y-0.5 rounded-3xl px-5 py-2.5 text-left text-pretty whitespace-normal sm:flex-nowrap" onClick={() => onRelax(need)}>
            <span className="shrink-0">{RELAX[need]}</span><span className="font-normal text-muted-foreground">多出 {adds.length} 款：{adds.join('、')}</span>
          </Button>
        ))}
      </EmptyContent>
    )}
  </Empty>
);
