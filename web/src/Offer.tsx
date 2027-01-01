// 中间，一个活动一页：要念的话，为什么适合，底下是打之前要知道的，或者客户的答复。
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { RotateCw } from 'lucide-react';
import { FIXED_REASONS, type RecommendedItem, type Reply } from '../../src/api.ts';
import { Badge } from '#ui/badge';
import { Button } from '#ui/button';
import { Skeleton } from '#ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '#ui/tabs';
import { CHOICES, answerIn, isPending, lostIn, phaseOf, type Call, type Desk } from './call.ts';
import { Before, Dock } from './Dock.tsx';
import { Speech } from './Speech.tsx';
import { scriptOf } from './speech.ts';
import { Why } from './Why.tsx';

export function Offer({ call, desk, item, before, onPick }: { call: Call; desk: Desk; item: RecommendedItem; /** 打之前要知道的。 */ before: string[]; onPick: (campaign: string) => void }) {
  const { cards: { items }, scripts } = call;
  const { campaign, benefit, disclosure } = item;
  const said = scripts[campaign];
  // 没有话术的，念活动原文
  const { lines, ask } = scriptOf(said?.reply?.text ?? `${benefit}。`, disclosure);
  const speech = <Speech key={said?.reply?.seq} lines={lines} />;
  // 从当前这个往后找，找到头再从第一个找
  const at = items.indexOf(item);
  const next = [...items.slice(at + 1), ...items.slice(0, at)].find((i) => answerIn(call, i.campaign) === undefined);
  const pages = useRef<HTMLDivElement>(null);
  /** “下一个”在底下，按了就没有了：从新的一页顶上看起，焦点也跟过去。 */
  const turn = (to: string) => {
    onPick(to);
    pages.current!.focus({ preventScroll: true });
    scrollTo(0, 0);
  };
  return (
    <Tabs ref={pages} tabIndex={-1} value={campaign} onValueChange={onPick} className="flex-1 gap-0 outline-none">
      <TabsList variant="line" aria-label="推荐的活动" activateOnFocus className="flex-wrap justify-start gap-2 p-0 pt-4 pb-5 group-data-horizontal/tabs:h-auto">
        {items.map((i) => (
          <TabsTrigger key={i.campaign} value={i.campaign} className="h-11 flex-none gap-0 px-5 text-[0.9375rem] after:hidden data-active:border-foreground!">{i.label}<Mark call={call} campaign={i.campaign} /></TabsTrigger>
        ))}
      </TabsList>
      {/* 只放当前这一页，换页时直接换掉：渐隐用的是滚动动画，留给组件去收，它会一直等动画播完 */}
      <TabsContent key={campaign} value={campaign} className="flex flex-col text-base focus-visible:ring-3 focus-visible:ring-ring/30">
        {said !== undefined && isPending(said) ? <Waiting>{speech}</Waiting> : speech}
        {said?.reply && <Fixed reply={said.reply} />}
        {said && said.error !== null && <p role="alert" className="mt-4 flex flex-wrap items-center gap-3 text-sm text-muted-foreground"><Button variant="line" size="pill" className="px-4 text-sm font-normal" onClick={() => void desk.write(item)}><RotateCw data-icon="inline-start" />重写话术</Button>{said.error}</p>}
        <Why item={item} benefit={said?.reply != null} />
        {phaseOf(call) === 'talking' ? <Dock call={call} desk={desk} item={item} ask={ask ?? '您愿意了解一下吗？'} next={next} onNext={turn} /> : before.length > 0 && <Before notes={before} />}
      </TabsContent>
    </Tabs>
  );
}

/** 活动名字旁边：客户怎么说的，或者没有记下来。 */
function Mark({ call, campaign }: { call: Call; campaign: string }) {
  const answer = answerIn(call, campaign);
  if (lostIn(call, campaign)) return <span className="ml-3.5 font-normal text-destructive">没有记下</span>;
  return answer && <span className="ml-3.5 animate-in font-normal text-muted-foreground duration-300 fade-in">{CHOICES[answer.outcome]}</span>;
}

/** 不是模型写的，说明是固定话术和为什么。 */
export const Fixed = ({ reply: { fixed } }: { reply: Reply }) => fixed !== null && <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground"><Badge variant="secondary">固定话术</Badge>{FIXED_REASONS[fixed]}</p>;

/** 等话术。一般半秒多；超过两秒先给出活动原文，不让人空等。 */
function Waiting({ children }: { children: ReactNode }) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), 2000);
    return () => clearTimeout(timer);
  }, []);
  if (late) return children;
  return <div role="status" aria-label="正在写话术" className="flex flex-col gap-5.5 py-1.5">{['w-2/5', 'w-1/3', 'w-4/5', 'w-3/5'].map((width) => <Skeleton key={width} className={`h-7 rounded-none ${width}`} />)}</div>;
}
