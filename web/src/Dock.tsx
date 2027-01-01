// 中间的底下：打之前是要先知道的，接通以后是必须照念的话和客户的答复。
import { useRef, useState } from 'react';
import type { RecommendedItem } from '../../src/api.ts';
import { Button } from '#ui/button';
import { Choices, detailIn, Follow, Lost, type Opened } from './Answers.tsx';
import { answerIn, CHOICES, type Call, type Desk } from './call.ts';

const DOCK = 'mt-auto flex flex-col border-t border-foreground bg-card px-6 pt-4.5 pb-5 outline-none lg:sticky lg:bottom-0 lg:z-10';

export const Before = ({ notes }: { notes: string[] }) => (
  <section aria-labelledby="before" className={`${DOCK} gap-1.5`}>
    <h2 id="before" className="text-[0.8125rem] leading-5 font-medium text-muted-foreground">打之前</h2>
    <ul className="text-lg leading-7">{notes.map((note) => <li key={note} className="py-1">{note}</li>)}</ul>
  </section>
);

/** ask 是话术最后那句问话，next 是还没有答复的下一个活动。 */
export function Dock({ call, desk, item: { campaign, label, disclosure }, ask, next, onNext }: { call: Call; desk: Desk; item: RecommendedItem; ask: string; next: RecommendedItem | undefined; onNext: (campaign: string) => void }) {
  const [opened, setOpened] = useState<Opened>(null);
  const box = useRef<HTMLDivElement>(null);
  const answer = answerIn(call, campaign);
  const read = call.read[campaign];
  const detail = detailIn(call, campaign);
  const of = { call, desk, campaign, label };
  /** 按下去就没有了的按钮，焦点留在这一块，键盘接着走。 */
  const stay = () => box.current!.focus({ preventScroll: true });
  return (
    <div ref={box} tabIndex={-1} className={`${DOCK} gap-3.5`}>
      {disclosure !== null && (!read && answer === undefined ? (
        <div className="-mx-6 -mt-4.5 flex flex-wrap items-center gap-x-5 gap-y-2.5 bg-brand-soft px-6 py-3.5">
          <p className="flex-[1_1_15rem] text-[1.375rem] leading-8.5"><span className="block text-[0.8125rem] leading-5 font-medium">必须照念</span>{disclosure}</p>
          <Button variant="brand" className="h-12 rounded-full border-0 px-5.5 text-base shadow-none hover:shadow-none" onClick={() => { stay(); desk.markRead(campaign); }}>念过了</Button>
        </div>
      ) : <p className="text-sm leading-5.5 text-muted-foreground"><b className="mr-3.5 font-medium text-foreground">{read ? '已照念' : '没有念到'}</b>{disclosure}</p>)}
      {answer && (
        <div className="flex flex-wrap items-center gap-3">
          <p role="status" className="leading-6">已记：{CHOICES[answer.outcome]}{detail && `，${detail}`}</p>
          {/* 约好的日子撤不掉，只能换一天 */}
          {answer.outcome === 'callback' ? <Button variant="line" size="pill" className="px-4.5 text-sm font-normal" aria-expanded={opened === 'callback'} onClick={() => setOpened(opened === 'callback' ? null : 'callback')}>换日子</Button>
            : <Button variant="line" size="pill" className="px-4.5 text-sm font-normal" onClick={() => { stay(); void desk.record(campaign, { outcome: 'not_mentioned' }); }}>撤销</Button>}
          {next && <Button variant="brand" size="pill" className="ml-auto border-0 px-5.5 shadow-none hover:shadow-none" onClick={() => onNext(next.campaign)}>下一个：{next.label}</Button>}
        </div>
      )}
      <Follow {...of} opened={opened === 'callback' ? opened : answer?.outcome === 'declined' ? 'declined' : null} onDone={() => { if (opened !== null) stay(); setOpened(null); }} />
      <Lost call={call} desk={desk} of={campaign} />
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <p className="text-xl leading-8">{ask}</p>
        <Choices {...of} opened={opened} onOpen={setOpened} className="flex-[1_1_17rem] gap-2.5" button="h-13 flex-1 px-3 text-base" />
      </div>
    </div>
  );
}
