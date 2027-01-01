// 底下右边：问助手。问答记录在输入框上面弹出来，能收起。
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowUp, ChevronDown } from 'lucide-react';
import { Button } from '#ui/button';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '#ui/input-group';
import { MessageScroller, MessageScrollerContent, MessageScrollerProvider, MessageScrollerViewport } from '#ui/message-scroller';
import { Exchange } from './Assistant.tsx';
import type { Call, Desk } from './call.ts';
import { useSlash } from './morph.ts';

export function Ask({ call: { asked, offered }, suggestions, desk: { ask, confirm } }: { call: Call; suggestions: string[]; desk: Desk }) {
  const [question, setQuestion] = useState('');
  const [open, setOpen] = useState(false);
  const input = useSlash();
  const box = useRef<HTMLElement>(null);
  const fresh = suggestions.filter((s) => asked.every((x) => x.question !== s));
  const shown = open && (asked.length > 0 || fresh.length > 0);
  // 窄屏上记录排在输入框上面，会把它顶到画面外
  useEffect(() => { if (shown) input.current!.scrollIntoView({ block: 'nearest' }); }, [shown, asked.length]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setOpen(true);
    if (question.trim() === '') return;
    void ask(question.trim());
    setQuestion('');
  };
  /** 焦点回到输入框再收：走到输入框会打开，后说的算。 */
  const fold = () => {
    input.current!.focus();
    setOpen(false);
  };
  return (
    <section ref={box} aria-label="助手" className="relative ml-auto w-full md:w-90" onKeyDown={(e) => { if (e.key === 'Escape' && shown) fold(); }}
      onBlur={(e) => { if (asked.length === 0 && !box.current!.contains(e.relatedTarget)) setOpen(false); }}>
      {shown && (
        <div className="flex animate-in flex-col border border-rule bg-card duration-300 fade-in slide-in-from-bottom-2 max-md:mb-3 max-md:max-h-[70dvh] md:absolute md:right-0 md:bottom-full md:mb-3 md:max-h-[min(36rem,60dvh)] md:w-104">
          {asked.length > 0 && <>
            <Button variant="ghost" size="pill" className="shrink-0 justify-between rounded-none border-b-border font-normal" onClick={fold}>收起<ChevronDown /></Button>
            <MessageScrollerProvider autoScroll>
              <MessageScroller className="h-auto flex-1">
                <MessageScrollerViewport aria-label="问答记录">
                  <MessageScrollerContent className="gap-5 px-5 pt-4 pb-6">
                    {asked.map((x, i) => <Exchange key={i} at={i} asked={x} known={offered.map((c) => c.disclosure)} onConfirm={confirm} />)}
                  </MessageScrollerContent>
                </MessageScrollerViewport>
              </MessageScroller>
            </MessageScrollerProvider>
          </>}
          {/* 按下去焦点不离开输入框，不然还没有点到就收起来了 */}
          {fresh.length > 0 && <ul onMouseDown={(e) => e.preventDefault()} className={`shrink-0 py-1 ${asked.length > 0 ? 'border-t' : ''}`}>{fresh.map((s) => <li key={s}><button type="button" onClick={() => { void ask(s); input.current!.focus(); }} className="min-h-11 w-full px-5 py-2 text-left text-sm text-muted-foreground outline-none transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:bg-muted">{s}</button></li>)}</ul>}
        </div>
      )}
      <form onSubmit={submit}>
        <InputGroup className="h-13 rounded-full border-rule bg-card dark:bg-card">
          <InputGroupInput ref={input} id="question" className="h-full scroll-mb-6 pl-5 text-base md:text-[0.9375rem]" value={question} onChange={(e) => setQuestion(e.target.value)} onFocus={() => setOpen(true)}
            aria-label="问助手" placeholder="问助手" maxLength={500} autoComplete="off" aria-keyshortcuts="/" />
          <InputGroupAddon align="inline-end" className="py-0 pr-2"><InputGroupButton type="submit" variant="secondary" size="icon-sm" className="size-11 rounded-full border-0" aria-label="发送"><ArrowUp strokeWidth={1.8} /></InputGroupButton></InputGroupAddon>
        </InputGroup>
      </form>
    </section>
  );
}
