// 客户来问：中间从上往下是三样需要，合适的产品，没有列进来的和原因。没有话术，不等模型。
import { useRef, useState } from 'react';
import { campaignsOn, type Call, type Desk, type Search } from './call.ts';
import { Bench } from './Desk.tsx';
import { NeedsBar } from './Needs.tsx';
import { barredBy } from './needs.ts';
import { Products } from './Products.tsx';

export function Inquiry({ call, search, desk }: { call: Call; search: Search; desk: Desk }) {
  const stage = useRef<HTMLElement>(null);
  /** 点开的那一款，空的是都收着。 */
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <Bench call={call} desk={desk} stage={stage} label="客户来问" suggestions={suggest(call, search, picked)}>
      {/* 窗口矮的时候产品那张卡不再缩，这一栏自己滚。两边和底下留出影子的地方 */}
      <div className="flex flex-col gap-3 md:-mx-3 md:-mb-6 md:min-h-0 md:flex-1 md:overflow-y-auto md:px-3 md:pb-6">
        <NeedsBar call={call} search={search} desk={desk} />
        <Products call={call} search={search} desk={desk} picked={picked} onPick={setPicked} />
      </div>
    </Bench>
  );
}

/** 现成的几个问题：点开的这一款（没有点开的看期限最长的）和挨着的那一款比，没有列进来的为什么，正在做的活动。 */
function suggest(call: Call, { found }: Search, picked: string | null): string[] {
  if (found === null) return [];
  const { products, unfit } = found;
  const opened = products.findIndex((p) => p.name === picked);
  const at = opened < 0 ? products.length - 1 : opened;
  const [one, other] = [products[at], products[at + 1] ?? products[at - 1]];
  const risky = unfit.find((p) => p.reasons.some((r) => r.bar === 'over_level' || r.bar === 'fluctuation')) ?? unfit.find((p) => p.reasons.some((r) => r.bar !== 'off_sale'));
  const [campaign] = one && opened >= 0 ? campaignsOn(call, one) : [];
  return [
    ...(one && other ? [`${one.name}和${other.name}有什么不同？`] : []),
    ...(barredBy(call.customer) !== null ? ['为什么没有理财和基金？'] : risky ? [`为什么没有${risky.name}？`] : []),
    ...(campaign ? [`${campaign.label}什么时候截止？`] : []),
  ];
}
