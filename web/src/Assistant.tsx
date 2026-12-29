// 右边：助手。问答记录自己滚动，输入框贴着底边。
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowUp, Check, FileText, ListChecks, Sparkles } from 'lucide-react';
import { FIXED_REASONS, OUTCOMES, type Condition, type RecommendedItem, type ToolUse } from '../../src/api.ts';
import { Badge } from '#ui/badge';
import { Bubble, BubbleContent } from '#ui/bubble';
import { Button } from '#ui/button';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '#ui/input-group';
import { Kbd } from '#ui/kbd';
import { Message, MessageAvatar, MessageContent } from '#ui/message';
import { MessageScroller, MessageScrollerContent, MessageScrollerItem, MessageScrollerProvider, MessageScrollerViewport } from '#ui/message-scroller';
import { Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceIcon, TraceLine, TraceTitle } from '#ui/trace';
import { isPending, type Asked, type Call } from './call.ts';
import { Evidence } from './Evidence.tsx';
import { Prose } from './Speech.tsx';

export function Assistant({ call: { asked, cards }, item, onAsk }: { call: Call; item: RecommendedItem | undefined; onAsk: (question: string) => Promise<void> }) {
  const [question, setQuestion] = useState('');
  const input = useRef<HTMLInputElement>(null);
  // 边打电话边问，手不离键盘。中文输入法下这个键出来的是顿号，所以看的是键位
  useEffect(() => {
    const jump = (e: KeyboardEvent) => {
      if (e.code !== 'Slash' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || (e.target instanceof Element && e.target.matches('input, textarea'))) return;
      e.preventDefault();
      input.current?.focus();
    };
    addEventListener('keydown', jump);
    return () => removeEventListener('keydown', jump);
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (question.trim() === '') return;
    void onAsk(question.trim());
    setQuestion('');
  };
  const suggestions = [...(item ? [`${item.label}什么时候截止？`] : ['为什么什么都没有推荐？']), ...cards.suppressed.slice(0, 2).map((held) => `为什么没有推荐${held.label}？`)]
    .filter((s) => asked.every((x) => x.question !== s));
  return (
    <section aria-label="助手" className={`flex min-h-0 flex-col gap-3 rounded-4xl bg-muted/45 p-3 md:col-start-2 xl:col-start-3 ${asked.length > 0 ? 'max-md:h-[75dvh]' : ''}`}>
      <MessageScrollerProvider autoScroll>
        <MessageScroller className="flex-1">
          <MessageScrollerViewport aria-label="问答记录">
            <MessageScrollerContent className="gap-5 px-2 pt-3 pb-6">
              {asked.map((x, i) => <Exchange key={i} at={i} asked={x} known={cards.items.map((c) => c.disclosure)} />)}
            </MessageScrollerContent>
          </MessageScrollerViewport>
        </MessageScroller>
      </MessageScrollerProvider>
      <div className="flex flex-col items-start gap-2">
        {suggestions.map((s) => <Button key={s} variant="outline" className="h-auto min-h-9 bg-card py-1.5 text-left whitespace-normal shadow-xs" onClick={() => { void onAsk(s); input.current?.focus(); }}>{s}</Button>)}
      </div>
      <form onSubmit={submit}>
        <InputGroup className="h-13 rounded-full bg-card shadow-lg shadow-shade/6 dark:bg-muted">
          <InputGroupAddon className="pl-4"><Sparkles /></InputGroupAddon>
          <InputGroupInput ref={input} id="question" className="h-full text-base md:text-base" value={question} onChange={(e) => setQuestion(e.target.value)}
            aria-label="问助手" placeholder="问助手" maxLength={500} autoComplete="off" />
          <InputGroupAddon align="inline-end" className="pr-2.5"><Kbd className="group-focus-within/input-group:hidden max-md:hidden">/</Kbd><InputGroupButton type="submit" variant="default" size="icon-sm" className="size-9 rounded-full" aria-label="发送"><ArrowUp /></InputGroupButton></InputGroupAddon>
        </InputGroup>
      </form>
    </section>
  );
}

function Exchange({ at, asked: { question, reply, error }, known }: { at: number; asked: Asked; known: (string | null)[] }) {
  const details = reply?.tools.flatMap((use) => (use.name === 'campaign_detail' ? [use.result.disclosure] : [])) ?? [];
  return (
    <>
      <MessageScrollerItem messageId={`${at}-q`} scrollAnchor className="animate-in duration-300 fade-in slide-in-from-bottom-3">
        <Message align="end"><MessageContent><Bubble variant="secondary" align="end"><BubbleContent>{question}</BubbleContent></Bubble></MessageContent></Message>
      </MessageScrollerItem>
      <MessageScrollerItem messageId={`${at}-a`}>
        <Message>
          <MessageAvatar className="size-8 self-start bg-card shadow-xs"><Sparkles className="size-4" /></MessageAvatar>
          <MessageContent className="gap-3 pt-1.5 leading-relaxed">
            {isPending({ reply, error }) && <TraceLine status="running"><TraceTitle>正在查</TraceTitle></TraceLine>}
            {error !== null && <p role="alert" className="text-destructive">{error}</p>}
            {reply && <Prose text={reply.text} disclosures={[...known, ...details]} />}
            {reply && reply.fixed !== null && <p className="flex items-center gap-2 text-xs text-muted-foreground"><Badge variant="secondary">固定话术</Badge>{FIXED_REASONS[reply.fixed]}</p>}
            {reply && reply.tools.length > 0 && <Trace className="gap-2">{reply.tools.map((use, i) => <Basis key={i} use={use} />)}</Trace>}
          </MessageContent>
        </Message>
      </MessageScrollerItem>
    </>
  );
}

const Source = ({ icon: Icon, children }: { icon: typeof Check; children: ReactNode }) => <TraceLine className="text-xs"><TraceIcon><Icon className="size-3.5" /></TraceIcon><TraceTitle className="whitespace-normal">{children}</TraceTitle></TraceLine>;

/** 这条回复依据的一次工具结果。 */
function Basis({ use }: { use: ToolUse }) {
  switch (use.name) {
    case 'recommend': return <Source icon={ListChecks}>{`推荐：${use.result.items.map((i) => i.label).join('、') || '没有适合的活动'}`}</Source>;
    case 'explain': return <Conditions title={`${use.result.label} ${use.result.conditions.length} 个条件`} conditions={use.result.conditions} />;
    case 'why_not': return use.result.failed.length > 0
      ? <Conditions title={`${use.result.label} ${use.result.failed.length} 个条件不满足`} conditions={use.result.failed} />
      : <Source icon={ListChecks}>{`${use.result.label}：适合，${use.result.suppressed === null ? '已经推荐了' : use.result.suppressed.by === null ? '名额满了' : `和${use.result.suppressed.by}一次只推一个`}`}</Source>;
    case 'campaign_detail': return <Source icon={FileText}>{use.result.label} <span className="whitespace-nowrap">{use.result.valid_from} 至 {use.result.valid_to}</span></Source>;
    case 'log_feedback': return <Source icon={Check}>{`已记 ${use.result.label} ${OUTCOMES[use.result.outcome]}`}</Source>;
  }
}

const Conditions = ({ title, conditions }: { title: string; conditions: Condition[] }) => (
  <TraceCollapsible>
    <TraceCollapsibleTrigger><Source icon={ListChecks}>{title}</Source></TraceCollapsibleTrigger>
    <TraceCollapsibleContent className="ml-0 border-0 px-0"><Evidence conditions={conditions} /></TraceCollapsibleContent>
  </TraceCollapsible>
);
