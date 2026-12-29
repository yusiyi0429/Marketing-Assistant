// 等来电：中间的号码框，几位可以试的合成客户，接过的来电。
import { Banknote, BellOff, ChartLine, CreditCard, PiggyBank, Shuffle } from 'lucide-react';
import { OUTCOMES, type Health } from '../../src/api.ts';
import { Badge } from '#ui/badge';
import { Card } from '#ui/card';
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '#ui/item';
import { OUTCOME_ICONS } from './Answers.tsx';
import type { Call, Desk } from './call.ts';
import { clock } from './format.ts';
import { Dial } from './Phone.tsx';

/** 手工构造的几位，见 src/synth/golden.ts。日期相对基准日，换一天也成立。 */
const SAMPLES = [
  ['900000111', '定期存款 10 天后到期', PiggyBank], ['900000121', '10 天前代发工资入账', Banknote], ['900000141', '理财产品 15 天后到期', ChartLine],
  ['900000261', '月日均资产 80 万元', CreditCard], ['900000002', '谢绝营销', BellOff], [null, '随机一位', Shuffle],
] as const;
/** 随机生成的客户从 1 号往后排，前 1,000 位总是有的。 */
const anyone = () => String(1 + Math.floor(1000 * Math.random()));

export function Idle({ state, desk }: { state: Health | null | undefined; desk: Desk }) {
  const { connecting, ended, answer, open } = desk;
  return (
    <main className="flex flex-1 flex-col items-center gap-12 px-4 pt-[16dvh] pb-12">
      <h1 className="animate-in font-heading text-4xl font-semibold duration-500 fade-in">等待来电</h1>
      <Dial desk={desk} trouble={state === undefined ? null : troubleOf(state)} />
      <section aria-labelledby="samples" className="w-full max-w-3xl animate-in duration-500 fade-in">
        <h2 id="samples" className="mb-3 px-5 text-sm font-medium text-muted-foreground">模拟来电</h2>
        <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
          {SAMPLES.map(([id, about, Icon]) => (
            <Item key={about} render={<button type="button" />} onClick={() => void answer(id ?? anyone())}
              className="rounded-3xl bg-card text-left shadow-sm shadow-shade/10 transition-all duration-300 ease-spring hover:-translate-y-0.5 hover:shadow-lg active:scale-97">
              <ItemMedia className="size-10 rounded-full bg-muted"><Icon className={`size-4.5 ${id !== null && connecting === id ? 'animate-ring' : ''}`} /></ItemMedia>
              <ItemContent><ItemTitle>{about}</ItemTitle>{id !== null && <ItemDescription>{id}</ItemDescription>}</ItemContent>
            </Item>
          ))}
        </div>
      </section>
      {ended.length > 0 && <Ended ended={ended} onOpen={open} />}
    </main>
  );
}

const timeOf = (at: number) => new Date(performance.timeOrigin + at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });

/** 接过的来电。点开能看，也能改结果。 */
const Ended = ({ ended, onOpen }: { ended: Call[]; onOpen: (no: number) => void }) => (
  <section aria-labelledby="ended" className="w-full max-w-3xl animate-in duration-500 fade-in">
    <h2 id="ended" className="mb-3 px-5 text-sm font-medium text-muted-foreground">已完成</h2>
    <Card className="gap-0 py-2">
      {ended.map(({ no, customerId, since, until, cards, outcomes }) => (
        <Item key={no} render={<button type="button" />} onClick={() => onOpen(no)} className="rounded-3xl px-5 text-left hover:bg-muted/60">
          <ItemContent className="flex-none"><ItemTitle>{customerId}</ItemTitle><ItemDescription>{timeOf(until!)} · {clock(Math.floor((until! - since) / 1000))}</ItemDescription></ItemContent>
          <span className="ml-auto flex flex-wrap justify-end gap-1.5">
            {cards.items.map(({ campaign, label }) => {
              const outcome = outcomes[campaign]?.outcome;
              if (outcome === undefined) return <Badge key={campaign} variant="destructive">{label} 没有记下</Badge>;
              const Icon = OUTCOME_ICONS[outcome];
              return <Badge key={campaign} variant="secondary"><Icon data-icon="inline-start" />{label} {OUTCOMES[outcome]}</Badge>;
            })}
          </span>
        </Item>
      ))}
    </Card>
  </section>
);

/** 接不了电话的原因，和怎么办。没有问题是空的。 */
function troubleOf(state: Health | null): string | null {
  if (state === null) return '连不上服务，看看 pnpm dev 还在不在运行';
  const down = Object.entries(state.services).filter(([, up]) => !up).map(([name]) => name);
  if (down.length === 0 && state.release !== null) return null;
  return `${down.length > 0 ? `没有运行：${down.join('、')}` : '还没有生效的发布'}，先执行 pnpm stack:up`;
}
