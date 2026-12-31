import { Badge } from '#ui/badge';
import { clausesOf, linesOf, runsOf } from './speech.ts';

type Props = { text: string; disclosures: (string | null)[] };

/** 要念给客户听的话：大字，一句一行。一行写不下的，在停顿的地方换行。必须披露语单独标出来，念过了就不再抢眼。 */
export const Speech = ({ text, disclosures, read }: Props & { read: boolean }) => (
  <div className="flex flex-col gap-[0.55em] text-[clamp(1.25rem,4.15cqi,1.625rem)] leading-normal font-medium">
    {linesOf(text, disclosures).map((line, i) => (
      <p key={i} style={{ animationDelay: `${i * 70}ms` }}
        className={`animate-in duration-500 fade-in slide-in-from-bottom-3 fill-mode-both ${line.must ? `rounded-3xl px-[0.85em] py-[0.7em] transition-colors ${read ? 'bg-muted/60' : 'bg-brand-soft'}` : ''}`}>
        {line.must && <Badge className={`mb-[0.5em] flex ${read ? 'bg-card text-muted-foreground' : 'bg-brand text-brand-foreground'}`}>必须照念</Badge>}
        {clausesOf(line.text).map((clause, k) => <span key={k} className="inline-block text-pretty">{clause}</span>)}
      </p>
    ))}
  </div>
);
/** 答客户经理的话：正文大小，不分行。日期不从中间断开。 */
export const Prose = ({ text, disclosures }: Props) => (
  <p className="whitespace-pre-line">
    {runsOf(text, disclosures).map((run, i) => (run.must
      ? <strong key={i} className="font-medium">{run.text}</strong>
      : run.text.split(/(\d{4}-\d{2}-\d{2})/).map((part, k) => (k % 2 === 1 ? <span key={`${i} ${k}`} className="whitespace-nowrap">{part}</span> : part))))}
  </p>
);
