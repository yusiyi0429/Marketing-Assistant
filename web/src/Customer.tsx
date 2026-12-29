// 左边：来电客户的资料。都是折算后的值，不带出生日期和账号。
import { useState } from 'react';
import { MessageSquareText, Phone, Smartphone } from 'lucide-react';
import type { Customer } from '../../src/api.ts';
import { Badge } from '#ui/badge';
import { Card, CardContent } from '#ui/card';
import { monthOf, yuan } from './format.ts';

const CHANNELS = { phone: ['电话', Phone], sms: ['短信', MessageSquareText], app: ['手机银行推送', Smartphone] } as const;
const dueText = (days: number) => (days > 0 ? `${days} 天后到期` : days === 0 ? '今天到期' : `已到期 ${-days} 天`);

export const CustomerPanel = ({ customer: { age, risk_level: risk, open_years: years, open_days: days, opted_out: optedOut, holdings, assets, contacts } }: { customer: Customer }) => (
  <aside aria-label="客户资料" className="no-scrollbar flex flex-col gap-5 *:shrink-0 md:max-h-[46dvh] md:scroll-fade-b md:overflow-y-auto xl:col-start-1 xl:max-h-none xl:min-h-0">
    <div className="px-1 pt-1">
      <p className="font-heading text-3xl font-semibold">{age} 岁</p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {optedOut && <Badge className="bg-card text-destructive">谢绝营销</Badge>}
        <Badge className="bg-card text-foreground">{risk === null ? '风险未评估' : `风险 ${risk} 级`}</Badge>
        <Badge className="bg-card text-foreground">开户 {years > 0 ? `${years} 年` : `${days} 天`}</Badge>
      </div>
    </div>
    {holdings.length > 0 && (
      <Card size="sm" className="gap-0 rounded-3xl py-1.5 shadow-sm">
        <ul className="divide-y divide-border/70">
          {holdings.map(({ name, amount, due_in: due }, i) => (
            <li key={i} className="grid grid-cols-[1fr_auto] gap-x-3 px-4 py-2.5">
              <span>{name}</span>{amount !== null && <b className="font-medium">{yuan(amount)}</b>}
              {due !== null && <small className={`text-xs ${due <= 30 ? 'font-medium text-foreground' : 'text-muted-foreground'}`}>{dueText(due)}</small>}
            </li>
          ))}
        </ul>
      </Card>
    )}
    {assets.length > 0 && <Assets assets={assets} />}
    {contacts.length > 0 && (
      <ul aria-label="近 90 天的联系" className="flex flex-wrap gap-1.5 px-1">
        {contacts.map(({ channel, days_ago: ago }, i) => {
          const [name, Icon] = CHANNELS[channel];
          return <li key={i}><Badge variant="outline"><Icon aria-label={name} data-icon="inline-start" />{ago === 0 ? '今天' : `${ago} 天前`}</Badge></li>;
        })}
      </ul>
    )}
  </aside>
);

/** 近半年每月一根柱子。上面写着的是最近一个月，指着哪根就换成哪个月。 */
function Assets({ assets }: { assets: Customer['assets'] }) {
  const [pointed, setPointed] = useState<number | null>(null);
  const at = pointed ?? assets.length - 1;
  const top = Math.max(...assets.map((a) => a.average));
  return (
    <Card size="sm" className="rounded-3xl shadow-sm">
      <CardContent>
        <p className="text-xs text-muted-foreground">{monthOf(assets[at]!.month)}日均资产</p>
        <p className="font-heading text-xl font-semibold" aria-hidden="true">{yuan(assets[at]!.average)}</p>
        <ol className="mt-4 flex gap-1.5" onPointerLeave={() => setPointed(null)}>
          {assets.map(({ month, average }, i) => (
            <li key={month} className="max-w-10 flex-1 text-center" onPointerEnter={() => setPointed(i)}>
              <span className="flex h-16 items-end"><i className={`w-full rounded-lg transition-colors duration-300 ${i === at ? 'bg-primary' : 'bg-muted'}`} style={{ height: `max(${(100 * average) / top}%, 6px)` }} /></span>
              <small className="mt-1.5 block text-[0.6875rem] text-muted-foreground">{Number(month.slice(5))}<span className="sr-only"> 月，{yuan(average)}</span></small>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
