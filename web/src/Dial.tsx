// 页头中间，没有在谈时：客户来问的，输入客户号就开始谈。
import { useState, type FormEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '#ui/input-group';
import type { Desk } from './call.ts';
import { useMorph, useSlash } from './morph.ts';

export function Dial({ desk: { connecting, start } }: { desk: Desk }) {
  const [customerId, setCustomerId] = useState('');
  const [refused, setRefused] = useState<string | null>(null);
  const input = useSlash();
  const box = useMorph();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setRefused(null);
    setRefused(await start(customerId, { from: 'typed' }));
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="relative">
      <InputGroup ref={box} className={`h-13 rounded-full border-rule bg-card sm:w-80 dark:bg-card ${refused === null ? '' : 'animate-shake'}`}>
        <label htmlFor="customer" className="shrink-0 pl-5.5 text-[0.9375rem] font-medium">客户来问</label>
        <InputGroupInput ref={input} id="customer" className="h-full text-[0.9375rem] max-md:text-base md:text-[0.9375rem]" value={customerId} onChange={(e) => { setCustomerId(e.target.value.replace(/\D/g, '').slice(0, 18)); setRefused(null); }}
          placeholder="输客户号" required inputMode="numeric" autoComplete="off" aria-keyshortcuts="/" aria-invalid={refused !== null} aria-describedby="refused" />
        <InputGroupAddon align="inline-end" className="py-0 pr-1.75">
          <InputGroupButton type="submit" variant="secondary" size="icon-sm" className="size-11 rounded-full border-0" aria-label="开始谈" aria-disabled={connecting !== null}><ArrowRight strokeWidth={1.8} /></InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      <p id="refused" role="alert" className={refused === null ? 'sr-only' : 'absolute top-full left-1/2 z-10 mt-2 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 animate-in border border-rule bg-card px-4 py-2 text-sm text-destructive duration-300 fade-in slide-in-from-top-1'}>{refused}</p>
    </form>
  );
}
