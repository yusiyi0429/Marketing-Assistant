import { clausesOf, runsOf } from './speech.ts';

/** 要念给客户听的话：大字，一句一行。一行写不下的，在停顿的地方换行。 */
export const Speech = ({ lines }: { lines: string[] }) => (
  <div className="flex flex-col gap-3 text-[1.4375rem] leading-9.5 tracking-[0.005em]">
    {lines.map((line, i) => (
      <p key={i} style={{ animationDelay: `${i * 70}ms` }} className="animate-in duration-500 fade-in slide-in-from-bottom-3 fill-mode-both">
        {clausesOf(line).map((clause, k) => <span key={k} className="inline-block text-pretty">{clause}</span>)}
      </p>
    ))}
  </div>
);
/** 答客户经理的话：正文大小，不分行。日期不从中间断开。 */
export const Prose = ({ text, disclosures }: { text: string; disclosures: (string | null)[] }) => (
  <p className="whitespace-pre-line">
    {runsOf(text, disclosures).map((run, i) => (run.must
      ? <strong key={i} className="font-medium">{run.text}</strong>
      : run.text.split(/(\d{4}-\d{2}-\d{2})/).map((part, k) => (k % 2 === 1 ? <span key={`${i} ${k}`} className="whitespace-nowrap">{part}</span> : part))))}
  </p>
);
