// 改口径：拖客群的门槛，当场看到圈到多少人、活动各能联系多少人，看过会写的几行再写进文件。见实施计划第 12.5 节。
// 人数一次全取来，拖的时候不再请求；停下来才问服务会写哪几行。
import { useMemo, useState } from 'react';
import { ArrowRight, Undo2 } from 'lucide-react';
import type { Editable, OntologyClass, Operator, Sweep, WrittenFiles } from '../../../src/api.ts';
import { Button } from '#ui/button';
import { Card } from '#ui/card';
import { EDGES } from '../Header.tsx';
import { get, post } from '../http.ts';
import { useLatest } from '../latest.ts';
import { Edits } from './Diff.tsx';
import { linesIn } from './edits.ts';
import { useDoing } from './doing.ts';
import { Editing, useChecked } from './Editing.tsx';
import { barsOf, gateIn, inUnit, shortOf } from './gate.ts';
import { Hit, HitHead, legendOf, type HitRow } from './Hits.tsx';
import { count, Failed, Pending, Point, Points, RULED, timeOf, Trouble, useTitle } from './parts.tsx';
import { candidateAt, impactAt, releaseAt, WORKING, WRITING } from './places.ts';

/** segment 是有门槛、有口径文件的客群。 */
export function ThresholdPage({ segment: { name, label, definition }, operator }: { segment: OntologyClass; operator: Operator }) {
  const target = definition!.file;
  const path = `/api/changes/${encodeURIComponent(target)}`;
  const [isText, setText] = useState(false);
  const { answer: sweep, trouble, again } = useLatest<Sweep>(`/api/ontology/segments/${name}/sweep`);
  const { answer: opened, trouble: absent, again: reopen, put } = useLatest<Editable>(path);
  useTitle(`改${label}的口径`);
  const className = `mx-auto w-full max-w-[96rem] flex-1 pb-8 ${EDGES}`;
  if (isText) return (
    <main className={className}>
      <Card className="mx-auto block max-w-4xl px-6 py-6 shadow-xl shadow-shade/5 md:px-9 md:py-8"><Editing target={target} operator={operator} back={impactAt(name)} action={<Button variant="ghost" size="sm" onClick={() => { setText(false); reopen(); }}>改门槛</Button>} /></Card>
    </main>
  );
  if (trouble !== null || absent !== null) return <main className={className}><Trouble onRetry={() => { again(); reopen(); }}>{(trouble ?? absent)!}</Trouble></main>;
  if (sweep === null || opened === null) return <Pending className={className} />;
  return <main className={className}><Moving sweep={sweep} opened={opened} path={path} operator={operator} onOpened={put} onText={() => setText(true)} /></main>;
}

function Moving({ sweep, opened, path, operator, onOpened, onText }: { sweep: Sweep; opened: Editable; path: string; operator: Operator; onOpened: (now: Editable) => void; onText: () => void }) {
  const { points, value: now, quotes } = sweep;
  const { change, drift, read_only: readOnly } = opened;
  const [gate, setGate] = useState(now);
  const [text, setText] = useState(inUnit(now, sweep));
  const [isTouched, setTouched] = useState(false);
  const read = gateIn(text, sweep);
  const moved = gate !== now;
  // 文件和正在运行的发布不一样，或者有改了没写的，挪回原来的数也是一处改动
  const draft = useMemo(() => (isTouched && readOnly === null && (moved || drift.length > 0 || change !== null) ? { gate } : null), [gate, isTouched, opened]);
  const checked = useChecked(path, draft, 350);
  const answer = draft === null ? null : checked?.answer ?? null;
  const isCurrent = checked?.of === draft;
  const { busy, refused, run } = useDoing();
  const waiting = `transition-opacity ${isCurrent ? '' : 'opacity-40 delay-300'}`;

  const go = (value: number, isOwn = true) => { setGate(value); setText(inUnit(value, sweep)); setTouched(isOwn); };
  const type = (typed: string) => {
    const next = typed.replace(/[^\d.]/g, '').slice(0, 9);
    const { value } = gateIn(next, sweep);
    setText(next);
    if (value !== null) { setGate(value); setTouched(true); }
  };
  const withdraw = () => void run('withdraw', () => post<Editable>(path, { operator_id: operator.id, definition: null }), onOpened);
  const save = async () => {
    await run('write', () => post<WrittenFiles>(`${path}/write`, { operator_id: operator.id, definition: draft, token: answer!.token }), () => { location.hash = releaseAt(WORKING); });
    void get<Editable>(path).then(onOpened, () => undefined); // 没写成的，文件多半变过，重新打开，会写哪几行也跟着重新问
  };

  const point = points.find((p) => p.value === gate)!;
  const old = points.find((p) => p.value === now) ?? point;
  const row = (name: string, label: string, what: string, before: number, after: number): HitRow => ({ name, label, what: `${what}，现在 ${count(before)}`, before, after, added: Math.max(0, after - before), removed: Math.max(0, before - after) });
  const rows = [row(sweep.segment, sweep.label, '客群', old.count, point.count), ...sweep.campaigns.map((c, i) => row(c.name, c.label, '能联系', old.contactable[i]!, point.contactable[i]!))];
  const [was, is] = [inUnit(now, sweep), inUnit(gate, sweep)];
  const says = answer?.files.some((f) => f.file.startsWith('ontology/')) ?? false; // 本体里的说明跟着改
  const problems = answer?.problems ?? [];
  const isClean = !moved && drift.length === 0 && change === null;
  return (
    <div className="flex flex-col gap-5 pt-1">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-2">
        <div className="min-w-0">
          <p className="flex flex-wrap gap-x-4 text-[0.9375rem] leading-6 font-medium">{sweep.label}<span id="gate-why" role="status" className="font-normal text-destructive">{read.value === null && read.why !== null && <span key={read.why} className="animate-in delay-500 duration-300 fill-mode-both fade-in">{read.why}</span>}</span></p>
          <h1 className="font-heading text-[clamp(1.375rem,5vw,1.875rem)] leading-[1.6] text-balance">
            {sweep.phrase}<span className="whitespace-nowrap">
              <input aria-label={`门槛，单位${sweep.unit}`} aria-invalid={read.value === null} aria-describedby="gate-why" inputMode="decimal" autoComplete="off" value={text} onChange={(e) => type(e.target.value)}
                className="mx-3 h-14 w-26 rounded-full align-[0.02em] border-2 border-brand bg-brand-soft px-3 pb-0.5 text-center outline-none focus-visible:ring-4 focus-visible:ring-brand/30" />
              {sweep.unit}
            </span>
          </h1>
        </div>
        <div className="mb-2 flex gap-1 max-sm:-ml-3"><Button variant="ghost" size="pill" className="px-3.5 text-sm font-normal text-muted-foreground" onClick={onText}>改原文</Button><Button variant="line" size="pill" className="px-4.5 text-sm font-normal" nativeButton={false} render={<a href={impactAt(sweep.segment)} />}>回到本体</Button></div>
      </div>
      <div className="grid items-start gap-x-14 gap-y-9 lg:grid-cols-[minmax(0,1fr)_18rem] xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-7">
          <Chart sweep={sweep} gate={gate} onGate={go} />
          <section aria-label="会动到的" className="@container"><HitHead title="会动到的" legend={legendOf(rows)} /><ul className="[&>li]:min-h-14.5">{rows.map((r) => <Hit key={r.name} {...r} />)}</ul></section>
        </div>
        <aside className="flex min-w-0 flex-col gap-7">
          {(isClean || says || problems.length > 0 || (moved && quotes.length > 0)) && <section aria-label="跟着要改的">
            <h2 className={`font-medium ${RULED}`}>跟着要改的</h2>
            {says && <div className={`border-b py-3.5 ${waiting}`}><p className="leading-6.5 font-medium">说明一起改</p><p className="mt-0.5 text-sm leading-6 text-pretty">{sweep.phrase} <s className="text-muted-foreground">{was}</s> {is} {sweep.unit}</p></div>}
            {moved && quotes.length > 0 && <div className="border-b py-3.5"><p className="leading-6.5 font-medium">{new Set(quotes.map((q) => q.campaign)).size} 份活动文档还写着 {was} {sweep.unit}</p><ul className="mt-0.5 text-sm leading-6">{quotes.map((q, i) => <li key={i}>{q.label}：{q.text}</li>)}</ul></div>}
            {problems.length > 0 && <div className={`border-b py-3.5 ${waiting}`}><p className="leading-6.5 font-medium">还要跟着改，不然写不进去</p><Points>{problems.map((p, i) => <Point key={i} text={p.message}>{p.file}{p.line !== null && ` 第 ${p.line} 行`}</Point>)}</Points></div>}
            {isClean && <p className="border-b py-3.5 leading-6.5">都对得上</p>}
          </section>}
          {change && (
            <section aria-label="改了还没有写的">
              <p className={`leading-6.5 font-medium ${change.stale ? 'text-destructive' : ''}`}>{change.stale ? '文件里的原文又变了，上次改的写不进去' : '上次改的还没有写进文件'}</p>
              <p className="text-sm leading-6 text-muted-foreground">{change.by} {timeOf(change.at)}，在这里写进去就换掉它</p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {!change.stale && <Button size="lg" variant="line" nativeButton={false} render={<a href={candidateAt(WRITING)} />}>去写进文件<ArrowRight data-icon="inline-end" /></Button>}
                <Button size="lg" variant="ghost" disabled={busy !== null} onClick={withdraw}><Undo2 data-icon="inline-start" />撤回</Button>
              </div>
            </section>
          )}
          {drift.length > 0 && <section aria-label="和发布不一样的"><h2 className="mb-2 text-[0.8125rem] leading-5 font-medium text-muted-foreground">文件里已经和正在运行的发布不一样</h2><Edits files={drift} /></section>}
          {answer && answer.files.length > 0 && <section aria-label="会写的几行" className={waiting}><h2 className="mb-2 text-[0.8125rem] leading-5 font-medium text-muted-foreground">会写的 {linesIn(answer.files)} 行</h2><Edits files={answer.files} /></section>}
          {answer && answer.refused !== null && <p role="status" className={`text-sm leading-6 ${waiting}`}>{answer.refused}</p>}
          {refused && <div className="-mt-5"><Failed>{refused.message}</Failed></div>}
          {readOnly !== null ? <p className="text-sm leading-6">{readOnly}</p> : draft !== null && (
            <div className="flex flex-wrap gap-2">
              <Button size="xl" disabled={!isCurrent || answer === null || answer.refused !== null || problems.length > 0 || read.value !== gate || busy !== null} onClick={() => void save()}>{busy === 'write' ? '正在写' : '写进文件'}</Button>
              {moved && <Button variant="line" size="xl" className="px-5 text-[0.9375rem] font-normal" disabled={busy !== null} onClick={() => go(now, false)}>还是 {was} {shortOf(sweep)}</Button>}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

const THUMB = 'appearance-none bg-transparent [&::-webkit-slider-thumb]:size-7 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-brand [&::-moz-range-thumb]:size-7 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-brand';

/** 每个门槛圈到多少人。现在的是空框，挪到的是实心。 */
function Chart({ sweep, gate, onGate }: { sweep: Sweep; gate: number; onGate: (value: number) => void }) {
  const { points, value: now } = sweep;
  const { bars, at } = useMemo(() => barsOf(sweep), [sweep]);
  const short = shortOf(sweep);
  const most = Math.max(1, ...points.map((p) => p.count));
  const heightOf = (n: number) => (92 * n) / most;
  const [chosen, old] = [gate, now].map((value) => points.find((p) => p.value === value));
  const [low, high] = [points[0]!, points.at(-1)!].map((p) => at(p.value)) as [number, number];
  const told = bars.find((b) => b.hasLabel);
  // 柱子之间的空，一半在左一半在右，这样每根的正中间就是它的门槛
  const cell = 'min-w-0 flex-1 px-px sm:px-[2.5px]';
  return (
    <section aria-label="每个门槛圈到多少人">
      <h2 className="text-[0.8125rem] leading-5 font-medium text-muted-foreground">每个门槛圈到多少人</h2>
      <div className="-mx-px sm:-mx-[2.5px]">
        <div className="relative mt-2 h-[clamp(14.75rem,37vh,21rem)]">
          <div aria-hidden className="absolute inset-x-0 top-9 bottom-0 flex items-end pb-px">
            {bars.map((b) => <span key={b.value} className={`${cell} h-full content-end`}><span style={{ height: `${heightOf(b.count)}%` }} className={`block ${b.value === gate ? 'bg-foreground' : b.value === now ? 'border-2 border-foreground' : 'bg-rule'}`} /></span>)}
          </div>
          <div aria-hidden className="absolute inset-x-px bottom-0 h-px bg-foreground sm:inset-x-[2.5px]" />
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-9 bottom-px text-[0.8125rem] leading-5 whitespace-nowrap">
            {bars[0]!.value !== gate && at(now) > 20 && <p className="absolute left-0.5 text-muted-foreground" style={{ bottom: `calc(${heightOf(bars[0]!.count)}% + 5px)` }}>{count(bars[0]!.count)} 人</p>}
            {old && now !== gate && <p className="absolute -translate-x-1/2 bg-background/70 px-1" style={{ left: `${at(now)}%`, bottom: `calc(${heightOf(old.count)}% + 5px)` }}>{count(old.count)}</p>}
          </div>
          <div aria-hidden className="absolute top-6 bottom-0 -ml-px w-0.5 bg-brand" style={{ left: `${at(gate)}%` }} />
          <p aria-hidden className={`absolute top-0 bg-brand px-3 text-sm leading-6.5 font-medium whitespace-nowrap text-brand-foreground ${at(gate) > 60 ? '-translate-x-full' : '-ml-px'}`} style={{ left: `${at(gate)}%` }}>{inUnit(gate, sweep)} {short}，{count(chosen!.count)} 人</p>
          <input type="range" aria-label={`门槛，单位${sweep.unit}`} aria-valuetext={`${inUnit(gate, sweep)} ${sweep.unit}，${count(chosen!.count)} 人`} min={0} max={points.length - 1} value={points.findIndex((p) => p.value === gate)} onChange={(e) => onGate(points[Number(e.target.value)]!.value)}
            className={`absolute -bottom-5.5 h-11 cursor-grab rounded-full active:cursor-grabbing ${THUMB} outline-none focus-visible:[&::-webkit-slider-thumb]:ring-4 focus-visible:[&::-webkit-slider-thumb]:ring-brand/30`}
            style={{ left: `calc(${low}% - 14px)`, width: `calc(${high - low}% + 28px)` }} />
        </div>
        <div aria-hidden className="flex pt-4.5 text-center text-[0.8125rem] leading-5 whitespace-nowrap text-muted-foreground">
          {bars.map((b) => <span key={b.value} className={`flex min-w-0 flex-1 justify-center ${b.value === now || b.value === gate ? 'text-foreground' : ''}`}>{b.hasLabel && <span>{inUnit(b.value, sweep)}{b === told ? ` ${short}` : b.value === now && now !== gate && <span className="max-sm:hidden"> 现在</span>}</span>}</span>)}
        </div>
      </div>
    </section>
  );
}
