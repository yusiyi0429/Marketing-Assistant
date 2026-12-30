// 中间这张卡，一个活动一页：要念的话、权益、为什么适合，底边记客户的答复。
import { useEffect, useState, type ReactNode } from 'react';
import { CircleAlert, Gift, RotateCw } from 'lucide-react';
import { FIXED_REASONS, OUTCOMES, type Outcome, type RecommendedItem, type Reply } from '../../src/api.ts';
import { Badge } from '#ui/badge';
import { Button } from '#ui/button';
import { Card } from '#ui/card';
import { Skeleton } from '#ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '#ui/tabs';
import { Answers, OUTCOME_ICONS } from './Answers.tsx';
import { isPending, lostIn, type Call, type Desk, type Said } from './call.ts';
import { Evidence } from './Evidence.tsx';
import { Speech } from './Speech.tsx';

export function Offer({ call, desk, item, onPick, onLinger }: { call: Call; desk: Desk; item: RecommendedItem; onPick: (campaign: string) => void; onLinger: (lingering: boolean) => void }) {
  const { cards: { items }, scripts, answers } = call;
  const { campaign, label, benefit, conditions } = item;
  return (
    <Card className="h-full gap-0 py-0 shadow-xl shadow-shade/5 max-md:overflow-clip">
      <Tabs value={campaign} onValueChange={onPick} className="min-h-0 flex-1 gap-0">
        <div className="no-scrollbar shrink-0 scroll-fade-x overflow-x-auto px-4 pt-4 md:px-6 md:pt-6">
          <TabsList aria-label="推荐的活动" activateOnFocus className="group-data-horizontal/tabs:h-11">
            {items.map((i) => (
              <TabsTrigger key={i.campaign} value={i.campaign} className="px-4">
                {i.label}<Mark outcome={answers[i.campaign]?.outcome} failed={lostIn(call, i.campaign) !== null} />
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {/* 只放当前这一页，换页时直接换掉：渐隐用的是滚动动画，留给组件去收，它会一直等动画播完 */}
        <TabsContent key={campaign} value={campaign} className="@container min-h-0 px-5 pt-6 pb-8 text-base focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset md:scroll-fade-y md:overflow-y-auto md:px-8">
          <Script item={item} said={scripts[campaign]} read={answers[campaign] !== undefined} onWrite={() => void desk.write(item)} />
          <div className="mt-8">
            <Evidence conditions={conditions}>
              {scripts[campaign]?.reply && <li className="flex items-baseline gap-x-3 py-3"><Gift aria-label="权益" className="size-4 shrink-0 translate-y-0.5" />{benefit}</li>}
            </Evidence>
          </div>
        </TabsContent>
      </Tabs>
      <div className="max-md:sticky max-md:bottom-0 max-md:before:absolute max-md:before:inset-x-0 max-md:before:bottom-full max-md:before:h-8 max-md:before:bg-linear-to-t max-md:before:from-card">
        <Answers call={call} desk={desk} campaign={campaign} label={label} onLinger={onLinger} />
      </div>
    </Card>
  );
}

/** 活动名旁边的记号：记了什么结果，或者没有记下来。 */
function Mark({ outcome, failed }: { outcome: Outcome | undefined; failed: boolean }) {
  if (failed) return <CircleAlert aria-label="没有记下" className="text-destructive" />;
  if (outcome === undefined) return null;
  const Icon = OUTCOME_ICONS[outcome];
  return <span className="flex size-5 animate-in items-center justify-center rounded-full bg-primary text-primary-foreground duration-300 zoom-in-50"><Icon aria-label={OUTCOMES[outcome]} className="size-3" strokeWidth={3} /></span>;
}

/** 现在要念的。没有话术的，念活动原文和披露语。 */
function Script({ item: { benefit, disclosure }, said, read, onWrite }: { item: RecommendedItem; said: Said | undefined; read: boolean; onWrite: () => void }) {
  const original = <Speech text={`${benefit}。${disclosure ?? ''}`} disclosures={[disclosure]} read={read} />;
  if (said !== undefined && isPending(said)) return <Waiting>{original}</Waiting>;
  if (!said?.reply) return (
    <>
      {original}
      {said && <p role="alert" className="mt-5 flex items-center gap-3 text-sm text-muted-foreground"><Button variant="secondary" size="sm" onClick={onWrite}><RotateCw data-icon="inline-start" />重写话术</Button>{said.error}</p>}
    </>
  );
  return <Written reply={said.reply} disclosures={[disclosure]} read={read} />;
}

/** 写好的话术。不是模型写的，说明是固定话术和为什么。 */
export const Written = ({ reply: { text, fixed }, disclosures, read }: { reply: Reply; disclosures: (string | null)[]; read: boolean }) => (
  <>
    <Speech text={text} disclosures={disclosures} read={read} />
    {fixed !== null && <p className="mt-5 flex items-center gap-2 text-sm text-muted-foreground"><Badge variant="secondary">固定话术</Badge>{FIXED_REASONS[fixed]}</p>}
  </>
);

/** 等话术。一般半秒多；超过两秒先给出活动原文，不让人空等。 */
function Waiting({ children }: { children: ReactNode }) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), 2000);
    return () => clearTimeout(timer);
  }, []);
  if (late) return children;
  return <div role="status" aria-label="正在写话术" className="flex flex-col gap-5 py-2">{['h-7 w-2/5', 'h-7 w-4/5', 'h-7 w-3/5', 'h-24 w-full', 'h-7 w-1/3'].map((size) => <Skeleton key={size} className={`rounded-3xl ${size}`} />)}</div>;
}
