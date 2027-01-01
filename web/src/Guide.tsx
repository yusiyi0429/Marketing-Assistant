// 右边：客户可能会问的，现成的答案；没有写到的问助手，问答接在下面。
import { useState, type FormEvent } from 'react';
import { ArrowUp } from 'lucide-react';
import type { Guide } from '../../src/api.ts';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '#ui/accordion';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '#ui/input-group';
import { MessageScroller, MessageScrollerContent, MessageScrollerProvider, MessageScrollerViewport } from '#ui/message-scroller';
import { Exchange } from './Assistant.tsx';
import { mustRead, type Call, type Desk } from './call.ts';
import { useSlash } from './morph.ts';

const ROW = 'min-h-12 items-center gap-3 rounded-none border-0 p-0 py-3 text-left text-[0.9375rem] leading-6 font-normal hover:no-underline focus-visible:ring-3 focus-visible:ring-ring/40';

/** campaign 是正在讲的活动，没有的是空的。suggestions 是替客户经理写好的问题，点了就问助手。 */
export function Questions({ call, desk: { ask, confirm }, campaign, questions = [], suggestions = [] }: { call: Call; desk: Desk; campaign?: string; questions?: Guide['questions'] | undefined; suggestions?: string[] }) {
  const title = campaign === undefined ? '问助手' : '客户可能会问';
  const { asked, offered } = call;
  const [question, setQuestion] = useState('');
  const input = useSlash();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (question.trim() === '') return;
    void ask(question.trim());
    setQuestion('');
  };
  return (
    <section aria-label={title} className="flex flex-col gap-4 max-xl:max-h-[85dvh] lg:col-start-1 lg:row-start-2 lg:self-start xl:sticky xl:top-25 xl:col-start-3 xl:row-start-1 xl:h-[calc(100dvh-8.25rem)]">
      <h2 className="shrink-0 border-t border-foreground pt-3 pb-2 leading-7 font-medium">{title}</h2>
      <MessageScrollerProvider autoScroll defaultScrollPosition="start">
        <MessageScroller className="-mt-4 h-auto flex-1">
          <MessageScrollerViewport aria-label="问答" className="scrollbar-gutter-auto">
            <MessageScrollerContent className="min-h-0 gap-0">
              {questions.length > 0 && (
                <Accordion key={campaign} defaultValue={[questions[0]!.ask]} className="overflow-visible rounded-none border-0">
                  {questions.map(({ ask, say }) => (
                    <AccordionItem key={ask} value={ask} className="border-t not-last:border-b-0 data-open:bg-transparent">
                      <AccordionTrigger className={`${ROW} **:data-[slot=accordion-trigger-icon]:hidden!`}>
                        <span className="flex-1">{ask}</span><span aria-hidden="true" className="text-muted-foreground group-aria-expanded/accordion-trigger:hidden">＋</span><span aria-hidden="true" className="hidden text-muted-foreground group-aria-expanded/accordion-trigger:inline">－</span>
                      </AccordionTrigger>
                      <AccordionContent className="-mx-4 pr-6 pb-3.5 text-[0.9375rem] leading-6.5">{say}</AccordionContent>
                    </AccordionItem>
                  ))}
                </Accordion>
              )}
              {suggestions.filter((s) => asked.every((x) => x.question !== s)).map((s) => <button key={s} type="button" className={`${ROW} w-full border-t outline-none`} onClick={() => { void ask(s); input.current!.focus(); }}>{s}</button>)}
              {asked.map((x, i) => <Exchange key={i} at={i} asked={x} known={offered.map((c) => c.disclosure)} onConfirm={confirm} isLocked={({ action, params }) => action === 'log_feedback' && params.outcome === 'accepted' && mustRead(call, params.campaign as string)} />)}
            </MessageScrollerContent>
          </MessageScrollerViewport>
        </MessageScroller>
      </MessageScrollerProvider>
      <form onSubmit={submit} className="shrink-0">
        <InputGroup className="h-13 rounded-full border-rule bg-card dark:bg-card">
          <InputGroupInput ref={input} id="question" className="h-full pl-5 text-[0.9375rem] max-md:text-base md:text-[0.9375rem]" value={question} onChange={(e) => setQuestion(e.target.value)}
            aria-label="问助手" placeholder="问别的" maxLength={500} autoComplete="off" aria-keyshortcuts="/" />
          <InputGroupAddon align="inline-end" className="py-0 pr-1.75"><InputGroupButton type="submit" variant="secondary" size="icon-sm" className="size-11 rounded-full border-0" aria-label="发送"><ArrowUp strokeWidth={1.8} /></InputGroupButton></InputGroupAddon>
        </InputGroup>
      </form>
    </section>
  );
}
