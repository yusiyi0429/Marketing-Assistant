// 试一位客户：算出来是多少，数了哪几条记录、没有数哪几条，卡在哪一格。换一样看，客户号还在，接着算。
import { useState } from 'react';
import { ArrowRight, Check, CircleHelp, X } from 'lucide-react';
import type { Ontology, Trial as Tried, TriedRecord } from '../../../src/api.ts';
import { Button } from '#ui/button';
import { InputGroup, InputGroupAddon, InputGroupInput } from '#ui/input-group';
import { post } from '../http.ts';
import { fading, Part, useAnswer } from './parts.tsx';

/** 一屏放得下的条数，再多的点开看。 */
const FEW = 8;

export function Trial({ ontology, path, params, customer, onCustomer }: { ontology: Ontology; path: string; params: Record<string, number>; customer: string; onCustomer: (id: string) => void }) {
  const [draft, setDraft] = useState(customer);
  const [again, setAgain] = useState(0);
  const { answer, trouble, waiting } = useAnswer(ontology, JSON.stringify([path, params, customer, again]), customer === '' ? null : () => post<Tried>(path, { customer_id: customer, params }));
  const submit = () => {
    onCustomer(draft.trim());
    setAgain(again + 1); // 同一位再试一次，数据可能变了
  };
  return (
    <Part title="试一位客户">
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <InputGroup className="mt-3 h-11 bg-card shadow-sm shadow-shade/10">
          <InputGroupInput aria-label="客户号" placeholder="客户号" inputMode="numeric" value={draft} onChange={(e) => setDraft(e.target.value)} className="pl-4 text-base" />
          <InputGroupAddon align="inline-end"><Button type="submit" size="icon-sm" aria-label="试一位客户" disabled={draft.trim() === ''}><ArrowRight /></Button></InputGroupAddon>
        </InputGroup>
      </form>
      <div aria-live="polite">
        {trouble !== null && <p className="mt-4 text-sm text-destructive">{trouble}</p>}
        {answer && <div className="animate-in duration-300 fade-in"><div className={fading(waiting)}><Result tried={answer} /></div></div>}
      </div>
    </Part>
  );
}

function Result({ tried }: { tried: Tried }) {
  if (tried.kind === 'records') return tried.records.length === 0 ? <p className="mt-5 text-sm text-muted-foreground">没有这类记录</p> : <Records records={tried.records} />;
  if (tried.kind === 'value') return <><Big>{tried.value}</Big><Records records={tried.records} /></>;
  const STATUS = { met: [Check, '满足'], not_met: [X, '不满足'], no_data: [CircleHelp, '没有数据'] } as const;
  return (
    <>
      <Big>{tried.isMember ? '属于' : '不属于'}</Big>
      <ul className="mt-3 flex flex-col gap-4">
        {tried.conditions.map(({ text, status, shown, records }) => {
          const [Icon, name] = STATUS[status];
          return (
            <li key={text} className="text-sm">
              <p className="flex gap-2.5"><Icon aria-label={name} className="mt-0.5 size-4 shrink-0" /><span>{text}{shown !== text && <b className="mt-0.5 block font-medium">{shown ?? name}</b>}</span></p>
              <Records records={records} />
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** 数字大，单位小。 */
function Big({ children }: { children: string | null }) {
  const [, number, unit] = /^([\d,.-]+)\s*(.*)$/.exec(children ?? '') ?? [];
  return <p className="mt-6 font-heading text-4xl font-semibold wrap-anywhere">{number ? <>{number} <span className="text-lg">{unit}</span></> : children ?? '没有值'}</p>;
}

/** 打了勾的数进去了。没有数进去的，卡住的那一格前面打叉。 */
function Records({ records }: { records: TriedRecord[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? records : records.slice(0, FEW);
  return (
    <>
      <ul className="mt-3">
        {shown.map(({ counted, cells }, i) => (
          <li key={i} className={`flex min-h-9 items-center gap-3 py-1 text-sm ${counted ? 'font-medium' : 'text-muted-foreground'}`}>
            <span role="img" aria-label={counted ? '数了' : '没有数'} className={`flex size-5 shrink-0 items-center justify-center rounded-full ${counted ? 'bg-primary text-primary-foreground' : 'border'}`}>{counted && <Check className="size-3" strokeWidth={3} />}</span>
            {cells.map((cell, j) => (
              <span key={j} className={`${j > 0 && j === cells.length - 1 ? 'ml-auto text-right' : ''} ${cell.met ? '' : 'font-medium text-foreground'}`}>{!cell.met && <X aria-label="不满足" className="mr-1 inline size-3.5 align-[-0.15em]" />}{cell.text}</span>
            ))}
          </li>
        ))}
      </ul>
      {records.length > shown.length && <Button variant="ghost" size="sm" className="mt-1 -ml-2" onClick={() => setAll(true)}>还有 {records.length - shown.length} 条</Button>}
    </>
  );
}
