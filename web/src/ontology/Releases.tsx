// 发布页：左边是还没有提交的改动和全部发布，右边是打开的那一个，一处一处复核，看人数怎么变，启用和回滚。见实施计划第 12.5 节。
import { useEffect, useState } from 'react';
import { ArrowLeft, Check, CheckCheck, ChevronDown, CircleCheck, CircleDashed, CircleDot, PencilLine, Undo2 } from 'lucide-react';
import { RELEASE_STATES, type CountChange, type Operator, type RefusedFiles, type ReleaseChange, type ReleaseDetail, type Releases, type ReleaseSummary } from '../../../src/api.ts';
import { Badge } from '#ui/badge';
import { Button } from '#ui/button';
import { Card } from '#ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '#ui/collapsible';
import { Empty, EmptyHeader, EmptyTitle } from '#ui/empty';
import { Textarea } from '#ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '#ui/toggle-group';
import { post } from '../http.ts';
import { useLatest } from '../latest.ts';
import { useDoing } from './doing.ts';
import { Diff } from './Diff.tsx';
import { count, Failed, fading, FOCUS, Part, Pending, Sheet, Title, Trouble, useTitle } from './parts.tsx';
import { releaseAt } from './places.ts';

/** 还没有提交的改动，在地址里占发布号的位置。 */
const WORKING = 'working';

const timeOf = (at: string) => new Date(at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export function ReleasesPage({ operator, name, onActivated }: { operator: Operator; name: string | null; onActivated: () => void }) {
  const { answer, trouble, waiting, again, put } = useLatest<Releases>('/api/releases');
  useEffect(() => { // 文件是在别处改的，回到这个标签页就重新看一遍
    const back = () => { if (document.visibilityState === 'visible') again(); };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, []);
  useTitle(name === null ? '发布' : name === WORKING ? '还没有提交' : `发布 ${name}`);
  if (answer === null) return trouble === null ? <Pending className="mx-auto w-full max-w-[96rem] flex-1 px-4 pb-4 md:px-6 md:pb-6" /> : <div className="mx-auto px-6"><Trouble onRetry={again}>{trouble}</Trouble></div>;

  const { working, releases } = answer;
  const running = releases.find((r) => r.state === 'running');
  // 接下来该做的那一样：先把复核做完，再启用，再提交
  const next = releases.find((r) => r.state === 'in_review') ?? releases.find((r) => r.state === 'ready' && r.id > (running?.id ?? 0));
  const nextName = next ? String(next.id) : working.length > 0 ? WORKING : null;
  const open = name ?? nextName ?? String(running?.id ?? releases[0]?.id); // 宽屏右边不空着
  const summary = releases.find((r) => String(r.id) === open);
  const row = { open, next: nextName };
  return (
    <main className="mx-auto grid w-full max-w-[96rem] flex-1 gap-6 px-4 pb-4 md:px-6 md:pb-6 lg:min-h-0 lg:grid-cols-[16.5rem_minmax(0,1fr)] xl:grid-cols-[19rem_minmax(0,1fr)]">
      <nav aria-label="发布" className={`-m-2 min-h-0 overflow-y-auto p-2 ${name !== null ? 'max-lg:hidden' : ''}`}>
        {trouble !== null && <Trouble onRetry={again}>{trouble}</Trouble>}
        {working.length > 0 && <Row name={WORKING} icon={PencilLine} label="还没有提交" side={`${working.length} 处`} {...row} />}
        {releases.map((r) => <Row key={r.id} name={String(r.id)} icon={r.state === 'running' ? CircleCheck : r.state === 'ready' ? CircleDot : CircleDashed} label={`发布 ${r.id}`} side={r.state === 'ready' ? timeOf(r.created_at) : RELEASE_STATES[r.state]} {...row} />)}
      </nav>
      <Card key={open} className={`block min-h-0 gap-0 overflow-y-auto py-0 shadow-xl shadow-shade/5 ${name === null ? 'max-lg:hidden' : ''}`}>
        <Button variant="ghost" size="sm" className="mt-5 ml-4 lg:hidden" nativeButton={false} render={<a href="#/releases" />}><ArrowLeft data-icon="inline-start" />全部</Button>
        {open === WORKING ? <Working changes={working} waiting={waiting} operator={operator} onSubmitted={(id) => { again(); location.hash = releaseAt(id); }} />
          : summary ? <Release summary={summary} running={running ?? null} operator={operator} onReviewed={again} onActivated={(now) => { put(now); onActivated(); }} />
          : <Empty><EmptyHeader><EmptyTitle>没有这个发布</EmptyTitle></EmptyHeader></Empty>}
      </Card>
    </main>
  );
}

/** 左边的一行。橙色只给接下来该做的那一样。 */
function Row({ name, icon: Icon, label, side, open, next }: { name: string; icon: typeof Check; label: string; side: string; open: string; next: string | null }) {
  const on = name === open;
  return (
    <a href={`#/releases/${name}`} aria-current={on ? 'true' : undefined}
      className={`mb-0.5 flex h-12 items-center gap-3 rounded-full px-4 text-sm font-medium transition-colors lg:h-11 ${FOCUS} ${on ? 'lg:bg-card lg:shadow-md lg:ring-1 lg:shadow-shade/5 lg:ring-foreground/5' : 'hover:bg-muted/60'}`}>
      <Icon className={`size-4 shrink-0 ${name === next ? 'text-brand' : 'text-muted-foreground'}`} /><span className="truncate">{label}</span><span className="ml-auto text-xs font-normal whitespace-nowrap text-muted-foreground">{side}</span>
    </a>
  );
}

/** 工作目录里改了、还没有提交的。 */
function Working({ changes, waiting, operator, onSubmitted }: { changes: ReleaseChange[]; waiting: boolean; operator: Operator; onSubmitted: (id: number) => void }) {
  const { busy, refused, run } = useDoing();
  const problems = (refused?.answer as Partial<RefusedFiles> | null)?.problems;
  if (changes.length === 0) return <Empty><EmptyHeader><EmptyTitle>没有还没提交的改动</EmptyTitle></EmptyHeader></Empty>;
  return (
    <div className="mx-auto max-w-4xl animate-in px-6 py-6 duration-300 fade-in md:px-9 md:py-8">
      <Title action={
        <Button size="lg" disabled={busy !== null || waiting} onClick={() => void run('submit', () => post<ReleaseDetail>('/api/releases', { operator_id: operator.id }), ({ id }) => onSubmitted(id))}>
          {busy ? '正在检查、算人数' : '提交复核'}
        </Button>
      }>还没有提交</Title>
      {refused && (
        <div role="alert" className="mt-5 rounded-3xl bg-destructive/10 px-5 py-4 text-sm">
          <p className="font-medium wrap-anywhere text-destructive">{refused.message}</p>
          {problems && <ul className="mt-3 flex flex-col gap-3">{problems.map((p, i) => <li key={i}>{p.message}<span className="mt-0.5 block text-xs text-muted-foreground">{p.file}{p.line !== null && ` 第 ${p.line} 行`}</span></li>)}</ul>}
        </div>
      )}
      <ul className="mt-7 flex flex-col gap-3">{changes.map((c) => <Change key={c.id} change={c} />)}</ul>
    </div>
  );
}

function Release({ summary, running, operator, onReviewed, onActivated }: { summary: ReleaseSummary; running: ReleaseSummary | null; operator: Operator; onReviewed: () => void; onActivated: (now: Releases) => void }) {
  const { id, state, created_by: by, reviewed_by: reviewer, created_at: at } = summary;
  const { answer, trouble, waiting, again, put } = useLatest<ReleaseDetail>(`/api/releases/${id}`);
  const { busy, refused, run } = useDoing();
  const open = state === 'in_review' || state === 'returned';
  const own = by === operator.name;
  const changes = answer?.changes ?? [];
  const left = changes.filter((c) => c.review?.verdict !== 'passed').length;
  const rest = changes.filter((c) => c.review === null).length; // 还没有表态的，退回的不算
  const review = (change: string, verdict: { verdict: 'passed' } | { verdict: 'returned'; reason: string }) =>
    run(change, () => post<ReleaseDetail>(`/api/releases/${id}/reviews`, { operator_id: operator.id, change_id: change, ...verdict }), (now) => { put(now); onReviewed(); });
  const passRest = () => run('rest', () => post<ReleaseDetail>(`/api/releases/${id}/pass-rest`, { operator_id: operator.id }), (now) => { put(now); onReviewed(); });
  const activate = () => run('activate', () => post<Releases>(`/api/releases/${id}/activate`, { operator_id: operator.id }), onActivated);
  const back = running !== null && id < running.id;
  return (
    <Sheet about={null} title={`发布 ${id}`} action={
      state !== 'ready' ? <Badge variant="secondary" className="h-7 px-3">{RELEASE_STATES[state]}</Badge> : (
        <Button size="lg" variant={back ? 'secondary' : 'default'} disabled={busy !== null} onClick={() => void activate()}>
          {back && <Undo2 data-icon="inline-start" />}{busy === 'activate' ? '正在切换' : back ? '回滚到这个发布' : '启用'}
        </Button>
      )
    } aside={answer?.counts && <Counts counts={answer.counts} />}>
      <p className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <span>{timeOf(at)}</span>{by && <span>{by}提交</span>}{reviewer && <span>{reviewer}复核</span>}{answer?.against != null && <span>和发布 {answer.against} 比</span>}{answer?.counts === null && <span>没有算过人数</span>}
      </p>
      {refused && <Failed>{refused.message}</Failed>}
      {trouble !== null ? <Trouble onRetry={again}>{trouble}</Trouble> : answer === null ? <Pending className="mt-7 h-80" /> : (
        <div className={fading(waiting && busy === null && changes.length === 0)}>
          <Part title={changes.length === 0 ? '没有改动' : `改动 ${changes.length} 处${open ? `，还有 ${left} 处没有通过${own ? '，要由另一个人复核' : ''}` : ''}`}>
            {/* 不放在“启用”那个位置：连点两下，第二下就启用了 */}
            {open && !own && rest > 1 && <Button className="mt-3" disabled={busy !== null} onClick={() => void passRest()}><CheckCheck data-icon="inline-start" />{rest === changes.length ? `全部通过 ${rest} 处` : `其余 ${rest} 处通过`}</Button>}
            <ul className="mt-3 flex flex-col gap-3">
              {changes.map((c) => <Change key={c.id} change={c} busy={busy === c.id} onReview={open && !own ? (verdict) => void review(c.id, verdict) : undefined} disabled={busy !== null} />)}
            </ul>
          </Part>
        </div>
      )}
    </Sheet>
  );
}

const KINDS = { added: '新加', changed: null, removed: '去掉' } as const;

/** 一处改动：说成中文的几条，点开是前后的原文。能复核的，下面是通过和退回。 */
function Change({ change: { file, title, kind, says, before, after, review }, busy = false, disabled = false, onReview }: {
  change: ReleaseChange; busy?: boolean; disabled?: boolean; onReview?: (verdict: { verdict: 'passed' } | { verdict: 'returned'; reason: string }) => void;
}) {
  const [returning, setReturning] = useState(false);
  const [reason, setReason] = useState(review?.reason ?? '');
  const verdict = returning ? 'returned' : review?.verdict ?? null;
  const pick = (picked: string | undefined) => {
    setReturning(picked === 'returned');
    if (picked === 'passed' && review?.verdict !== 'passed') onReview!({ verdict: 'passed' });
  };
  return (
    <li className="rounded-3xl bg-background px-5 pt-4 pb-3">
      <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1"><b className="text-base font-medium">{title}</b>{KINDS[kind] && <Badge variant="outline">{KINDS[kind]}</Badge>}</p>
      <ul className="mt-1.5 flex flex-col gap-1 text-sm leading-relaxed">{says.map((text, i) => <li key={i} className="wrap-anywhere">{text}</li>)}</ul>
      <Collapsible className="mt-2">
        <CollapsibleTrigger className={`group/diff -mx-2 flex h-8 max-w-full items-center gap-1.5 rounded-full px-2 text-xs text-muted-foreground transition-colors hover:text-foreground ${FOCUS}`}>
          <span className="truncate">{file}</span><ChevronDown className="size-3.5 shrink-0 transition-transform duration-300 ease-spring group-data-panel-open/diff:rotate-180" />
        </CollapsibleTrigger>
        <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 data-ending-style:h-0 data-starting-style:h-0">
          <div className="py-2 pl-2"><Diff before={before} after={after} /></div>
        </CollapsibleContent>
      </Collapsible>
      {onReview && (
        <div className="mt-2 pb-1.5">
          <ToggleGroup aria-label="复核" value={verdict === null ? [] : [verdict]} onValueChange={([picked]) => pick(picked)} disabled={disabled} className="gap-2">
            <ToggleGroupItem value="passed" variant="answer"><Check />通过</ToggleGroupItem>
            <ToggleGroupItem value="returned" variant="answer"><Undo2 />退回</ToggleGroupItem>
          </ToggleGroup>
          {returning && (
            <form className="mt-3 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); onReview({ verdict: 'returned', reason: reason.trim() }); setReturning(false); }}>
              <Textarea autoFocus aria-label="退回的原因" placeholder="原因" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} className="min-h-11 bg-card py-2.5" />
              <Button type="submit" size="lg" disabled={reason.trim() === '' || busy}>退回</Button>
            </form>
          )}
        </div>
      )}
      {review && !returning && <p className="pb-1.5 text-xs leading-relaxed text-muted-foreground">{review.by}{review.verdict === 'passed' ? '通过' : `退回：${review.reason}`}</p>}
    </li>
  );
}

/** 能联系的人数，变了的在前，点开看几个例子。 */
function Counts({ counts }: { counts: CountChange[] }) {
  const moved = counts.filter((c) => c.added > 0 || c.removed > 0).sort((a, b) => b.added + b.removed - a.added - a.removed);
  const same = counts.filter((c) => c.added === 0 && c.removed === 0);
  const total = (of: 'before' | 'after') => counts.reduce((sum, c) => sum + c[of], 0);
  return (
    <>
      <Part title={`能联系的，${counts.length} 个活动合计`}>
        <p className="mt-1.5 flex flex-wrap items-baseline gap-x-2.5 font-heading text-2xl font-semibold">
          {total('before') !== total('after') && <span className="text-base font-normal text-muted-foreground line-through">{count(total('before'))}</span>}{count(total('after'))}<span className="font-sans text-xs font-normal text-muted-foreground">人次</span>
        </p>
      </Part>
      {moved.length > 0 && <Part title={`变了 ${moved.length} 个`}><ul className="mt-1.5">{moved.map((c) => <Moved key={c.campaign} {...c} />)}</ul></Part>}
      {same.length > 0 && <Part title={`${same.length} 个不变`}><p className="mt-2 text-sm leading-relaxed text-muted-foreground">{same.map((c) => c.label).join('、')}</p></Part>}
    </>
  );
}

const Moved = ({ label, before, after, added, removed, added_examples: more, removed_examples: fewer }: CountChange) => (
  <li>
    <Collapsible>
      <CollapsibleTrigger className={`group/moved -mx-3 flex w-[calc(100%+--spacing(6))] items-center gap-3 rounded-2xl px-3 py-2 text-left text-sm transition-colors hover:bg-card ${FOCUS}`}>
        <span className="min-w-0"><span className="block font-medium">{label}</span><span className="mt-0.5 block text-xs text-muted-foreground">{[added > 0 && `多 ${count(added)} 位`, removed > 0 && `少 ${count(removed)} 位`].filter(Boolean).join('，')}</span></span>
        <span className="ml-auto shrink-0 text-right"><span className="block font-medium">{count(after)}</span><span className="mt-0.5 block text-xs text-muted-foreground">原来 {count(before)}</span></span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform duration-300 ease-spring group-data-panel-open/moved:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 data-ending-style:h-0 data-starting-style:h-0">
        <div className="pt-1 pb-3 text-xs leading-relaxed"><Examples title="多出来的，原来是" texts={more} /><Examples title="少掉的，现在是" texts={fewer} /></div>
      </CollapsibleContent>
    </Collapsible>
  </li>
);
const Examples = ({ title, texts }: { title: string; texts: string[] }) => texts.length > 0 && (
  <><p className="mt-1.5 text-muted-foreground">{title}</p><ul>{texts.map((text, i) => <li key={i} className="mt-1">{text}</li>)}</ul></>
);
