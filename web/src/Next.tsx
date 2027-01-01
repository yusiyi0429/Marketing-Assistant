// 结束以后：打了多久，谈了几个活动，每个活动能改答复，接着联系谁。
import { useState } from 'react';
import type { RecommendedItem } from '../../src/api.ts';
import { Button } from '#ui/button';
import { entryOf, type Upcoming } from './ahead.ts';
import { Answers, detailIn } from './Answers.tsx';
import { answerIn, CHOICES, kindOf, type Call, type Desk } from './call.ts';
import { dueText } from './Customer.tsx';
import { clock, rounded, wan } from './format.ts';

/** 除了下一位，再写几位。 */
const REST = 2;

/** 打了多久，客户怎么说的。没有接通的没有时长。 */
function summaryOf(call: Call): string {
  const { customer, since, until, offered } = call;
  if (since === null) return '没接通';
  if (customer.opted_out) return '已登记，以后都别再联系';
  const talked = offered.filter((i) => answerIn(call, i.campaign)).length;
  return `打了 ${clock(Math.floor((until! - since) / 1000))}，${talked === 0 ? '没有谈活动' : `谈了 ${talked} 个活动`}`;
}
/** 名字下面写的。采纳的写照念过没有。 */
function noteOf(call: Call, { campaign, disclosure }: RecommendedItem): string {
  const answer = answerIn(call, campaign);
  if (!answer) return '没谈到';
  if (answer.outcome === 'accepted') return disclosure === null ? '' : call.read[campaign] ? '照念过了' : '没有念到';
  return detailIn(call, campaign);
}

export function Ended({ call, desk }: { call: Call; desk: Desk }) {
  const { customer, since, offered } = call;
  return (
    <>
      <h2 className="py-5 font-heading text-[2rem] leading-12 tracking-[-0.005em] max-sm:text-2xl max-sm:leading-9">{summaryOf(call)}</h2>
      {since !== null && offered.length > 0 && (
        <ul className="border-b lg:border-b-0">
          {offered.map((item) => {
            const { campaign, label } = item;
            const answer = answerIn(call, campaign);
            const name = <div className="min-w-0 flex-[1_1_15rem]"><h3 className="text-lg leading-7">{label}</h3><p className="text-[0.8125rem] leading-5 text-muted-foreground">{noteOf(call, item)}</p></div>;
            // 谢绝营销以后不能再改活动的答复
            return <li key={campaign} className="border-t py-4">{customer.opted_out ? <div className="flex items-center gap-6">{name}{answer && <span className="text-[0.9375rem]">{CHOICES[answer.outcome]}</span>}</div> : <Answers call={call} desk={desk} campaign={campaign} label={label}>{name}</Answers>}</li>;
          })}
        </ul>
      )}
      {desk.ahead.length > 0 && <Next ahead={desk.ahead} desk={desk} />}
    </>
  );
}

/** 什么时候，为什么联系，和几句情况。 */
type Row = { when: string; about: string; facts: string[] };
function rowOf(next: Upcoming): Row {
  if (next.from === 'appointment') {
    const { days_over: over, time, reason, age, demand, maturing } = next.who;
    return { when: over > 0 ? `过了 ${over} 天` : time ?? '今天', about: reason, facts: [`${age} 岁`, ...(maturing ? [`${maturing.name} ${wan(maturing.amount)}，${dueText(maturing.due_in)}`] : demand > 0 ? [`活期 ${wan(demand)}`] : [])] };
  }
  if (next.from === 'soon') {
    const { age, maturing: { name, amount, due_in: days }, campaigns } = next.who;
    return { when: days === 0 ? '今天' : `${days} 天后`, about: `${name}到期，能谈 ${campaigns} 个活动`, facts: [`${age} 岁`, wan(amount)] };
  }
  const { who: { measure, maturing, missed_today: missed, other_campaigns: others }, list: { label, order }, rank } = next;
  const measured = measure !== null && order !== null ? `${order.label} ${order.unit === '元' ? wan(measure) : `${rounded(measure)}${order.unit === null ? '' : ` ${order.unit}`}`}` : null;
  const [about = label, ...facts] = [...(maturing ? [`${maturing.name} ${wan(maturing.amount)}，${dueText(maturing.due_in)}`] : []), ...(measured ? [measured] : [])];
  return { when: `第 ${rank} 位`, about, facts: [...facts, ...(others > 0 ? [`还能谈另外 ${others} 个活动`] : []), ...(missed > 0 ? [`今天 ${missed} 次没接通`] : [])] };
}

/** 接着联系的一位，和后面的两位。 */
function Next({ ahead: [first, ...rest], desk: { connecting, start } }: { ahead: Upcoming[]; desk: Desk }) {
  const [refused, setRefused] = useState<{ id: string; reason: string } | null>(null);
  const id = first!.who.customer_id;
  const { when, about, facts } = rowOf(first!);
  // 客户来问时约的，没有准备这一步
  const verb = kindOf(entryOf(first!)) === 'outreach' ? '准备' : '联系';
  const go = async () => {
    const reason = await start(id, entryOf(first!));
    if (reason !== null) setRefused({ id, reason });
  };
  return (
    <section aria-labelledby="next" className="mt-14">
      <h2 id="next" className="border-b border-foreground pb-2 text-[0.8125rem] leading-5 font-medium text-muted-foreground">下一位</h2>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-4 pt-6 pb-6.5">
        <p className="w-21 text-[0.9375rem] leading-6 font-medium">{when}</p>
        <div className="flex min-w-0 flex-[1_1_16rem] flex-col gap-1.5">
          <h3 className="font-heading text-[1.6875rem] leading-9.5 tracking-[-0.005em] text-balance">{about}</h3>
          <p className="flex flex-wrap gap-x-3.5 text-sm leading-5.5 text-muted-foreground"><b className="font-medium text-foreground">{id}</b>{facts.map((fact) => <span key={fact}>{fact}</span>)}</p>
        </div>
        <Button variant="brand" aria-label={`${verb} ${id}`} aria-disabled={connecting !== null} className="h-14 rounded-full border-0 px-8.5 text-[1.0625rem] shadow-none hover:shadow-none" onClick={() => void go()}>{verb}</Button>
        {refused?.id === id && <p role="alert" className="basis-full text-sm text-destructive">{refused.reason}</p>}
      </div>
      <ul>
        {rest.slice(0, REST).map((next) => {
          const row = rowOf(next);
          return (
            <li key={next.who.customer_id} className="flex min-h-15 flex-wrap items-center gap-x-6 gap-y-1 border-t py-2 last:border-b">
              <span className="w-21 text-[0.9375rem] leading-6 font-medium">{row.when}</span>
              <span className="min-w-0 flex-[1_1_16rem] leading-6">{row.about}</span>
              <span className="flex gap-3.5 text-sm leading-5.5 text-muted-foreground"><b className="font-medium text-foreground">{next.who.customer_id}</b>{row.facts[0]}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
