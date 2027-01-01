// 问助手的一问一答：正文，提议的动作，依据的工具结果。
import type { ReactNode } from 'react';
import { Check, FileText, ListChecks, Scale, Search } from 'lucide-react';
import { FIXED_REASONS, type Condition, type FitProduct, type Proposal, type ToolUse, type UnfitProduct } from '../../src/api.ts';
import { Badge } from '#ui/badge';
import { Button } from '#ui/button';
import { MessageScrollerItem } from '#ui/message-scroller';
import { Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceIcon, TraceLine, TraceTitle } from '#ui/trace';
import { isPending, type Asked, type Desk, type Progress } from './call.ts';
import { Evidence } from './Evidence.tsx';
import { withWeekday } from './format.ts';
import { heldBy, verdictOf } from './held.ts';
import { needsText, productText } from './needs.ts';
import { Prose } from './Speech.tsx';

/** 这次工具结果里要照念的话，正文里提到了就标出来。 */
function disclosuresIn(use: ToolUse): (string | null)[] {
  switch (use.name) {
    case 'campaign_detail': return [use.result.disclosure];
    case 'find_products': case 'compare_products': return use.result.products.flatMap((p) => ('campaigns' in p ? [p.disclosure, ...p.campaigns.map((c) => c.disclosure)] : []));
    default: return [];
  }
}

/** isLocked 是还不能确认的提议：话没有照念，不能记采纳。 */
export function Exchange({ at, asked: { question, reply, error, confirmed }, known, onConfirm, isLocked = () => false }: { at: number; asked: Asked; known: (string | null)[]; onConfirm: Desk['confirm']; isLocked?: (proposal: Proposal) => boolean }) {
  const details = reply?.tools.flatMap(disclosuresIn) ?? [];
  return (
    <>
      <MessageScrollerItem messageId={`${at}-q`} scrollAnchor className="animate-in border-t pt-3 pb-2 text-[0.9375rem] leading-6 font-medium duration-300 fade-in">{question}</MessageScrollerItem>
      <MessageScrollerItem messageId={`${at}-a`} className="flex flex-col gap-3 pb-4 text-[0.9375rem] leading-6.5">
        {isPending({ reply, error }) && <TraceLine status="running"><TraceTitle>正在查</TraceTitle></TraceLine>}
        {error !== null && <p role="alert" className="text-destructive">{error}</p>}
        {reply && <Prose text={reply.text} disclosures={[...known, ...details]} />}
        {reply?.proposals.map((proposal, i) => <Confirm key={i} proposal={proposal} state={confirmed[i]} locked={isLocked(proposal)} onConfirm={() => void onConfirm(reply, i)} />)}
        {reply && reply.fixed !== null && <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><Badge variant="secondary">固定话术</Badge>{FIXED_REASONS[reply.fixed]}</p>}
        {reply && reply.tools.length > 0 && <Trace className="gap-2">{reply.tools.map((use, i) => <Basis key={i} use={use} />)}</Trace>}
      </MessageScrollerItem>
    </>
  );
}

/** 助手提议的一个动作，点了确认才写下。 */
function Confirm({ proposal: { label, fields }, state, locked, onConfirm }: { proposal: Proposal; state: Progress | undefined; locked: boolean; onConfirm: () => void }) {
  const saved = state === 'saved';
  const settled = saved || state === 'saving';
  return (
    <div className="flex animate-in flex-col gap-3 border border-rule bg-card p-4 text-sm leading-5.5 duration-300 fade-in slide-in-from-bottom-2">
      <b className="font-medium">{label}</b>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
        {fields.map((f) => <div key={f.label} className="col-span-2 grid grid-cols-subgrid"><dt className="text-muted-foreground">{f.label}</dt><dd className="break-words">{withWeekday(f.value)}</dd></div>)}
      </dl>
      {typeof state === 'object' && <p role="alert" className="text-destructive">{state.error}</p>}
      {locked && !settled && <p>必须照念的还没有念</p>}
      <Button variant={saved || locked ? 'secondary' : 'default'} size="pill" className="w-full aria-disabled:cursor-default" aria-disabled={settled || locked} onClick={() => { if (!settled && !locked) onConfirm(); }}>{saved && <Check data-icon="inline-start" />}{saved ? '已确认' : '确认'}</Button>
    </div>
  );
}

const Source = ({ icon: Icon, children }: { icon: typeof Check; children: ReactNode }) => <TraceLine className="text-xs"><TraceIcon><Icon className="size-3.5" /></TraceIcon><TraceTitle className="whitespace-normal">{children}</TraceTitle></TraceLine>;

/** 这条回复依据的一次工具结果。 */
function Basis({ use }: { use: ToolUse }) {
  switch (use.name) {
    case 'recommend': return <Source icon={ListChecks}>{`推荐：${use.result.items.map((i) => i.label).join('、') || '没有适合的活动'}`}</Source>;
    case 'explain': return <Conditions title={`${use.result.label}：${verdictOf(use.result)}，${use.result.conditions.length} 个条件`} conditions={use.result.conditions} />;
    case 'why_not': {
      const { label, failed, suppressed } = use.result;
      return failed.length > 0 ? <Conditions title={`${label}：${verdictOf(use.result)}，${failed.length} 个条件不满足`} conditions={failed} />
        : <Source icon={ListChecks}>{`${label}：${verdictOf(use.result)}，${suppressed === null ? '已经推荐了' : heldBy(suppressed)}`}</Source>;
    }
    case 'campaign_detail': return <Source icon={FileText}>{use.result.label} <span className="whitespace-nowrap">{use.result.valid_from} 至 {use.result.valid_to}</span></Source>;
    case 'find_products': {
      const { needs, products, unfit } = use.result;
      return <Listed icon={Search} title={`找产品：${needsText(needs)}，${products.length} 款合适`} products={products.length > 0 ? products : unfit} />;
    }
    case 'compare_products': return <Listed icon={Scale} title={`比较：${use.result.products.map((p) => p.name).join('、')}`} products={use.result.products} />;
  }
}

/** 工具给的几款产品，点开看各款的期限、起购和等级，不能买的看原因。 */
const Listed = ({ icon, title, products }: { icon: typeof Check; title: string; products: (FitProduct | UnfitProduct)[] }) => (
  <TraceCollapsible>
    <TraceCollapsibleTrigger><Source icon={icon}>{title}</Source></TraceCollapsibleTrigger>
    <TraceCollapsibleContent className="ml-0 border-0 px-0">
      <ul className="divide-y border-y text-sm">
        {products.map((p) => <li key={p.name} className="py-3"><b className="block font-medium text-foreground">{p.name}</b>{productText(p)}</li>)}
      </ul>
    </TraceCollapsibleContent>
  </TraceCollapsible>
);

const Conditions = ({ title, conditions }: { title: string; conditions: Condition[] }) => (
  <TraceCollapsible>
    <TraceCollapsibleTrigger><Source icon={ListChecks}>{title}</Source></TraceCollapsibleTrigger>
    <TraceCollapsibleContent className="ml-0 border-0 px-0"><Evidence conditions={conditions} /></TraceCollapsibleContent>
  </TraceCollapsible>
);
