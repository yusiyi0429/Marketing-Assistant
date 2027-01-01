// 发布页：一次看一个发布。会动到人的一处一处复核，不动到人的一起通过，都通过了才能启用，也能回滚。见实施计划第 12.5 节。
import { useEffect, type ReactNode } from 'react';
import { ArrowRight, Check, ChevronDown } from 'lucide-react';
import { RELEASE_STATES, type CountChange, type Operator, type RefusedFiles, type ReleaseChange, type ReleaseDetail, type Releases, type ReleaseSummary } from '../../../src/api.ts';
import { Button } from '#ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '#ui/dropdown-menu';
import { Empty, EmptyHeader, EmptyTitle } from '#ui/empty';
import { EDGES } from '../Header.tsx';
import { post } from '../http.ts';
import { useLatest } from '../latest.ts';
import { Moved, Moving, SMALL, Table, type Verdict } from './Change.tsx';
import { useDoing } from './doing.ts';
import { count, Failed, Pending, timeOf, Trouble, useTitle } from './parts.tsx';
import { releaseAt, WORKING } from './places.ts';
import { nextOf, split, titleOf } from './review.ts';

/** onChanged 是复核、提交过以后，页头上的数要重新取。 */
export function ReleasesPage({ operator, name, onChanged, onActivated }: { operator: Operator; name: string | null; onChanged: () => void; onActivated: () => void }) {
  const { answer, trouble, waiting, again, put } = useLatest<Releases>('/api/releases');
  useEffect(() => { // 文件是在别处改的，回到这个标签页就重新看一遍
    const back = () => { if (document.visibilityState === 'visible') again(); };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, []);
  useTitle(name === null ? '发布' : name === WORKING ? '还没有提交' : `发布 ${name}`);
  const className = `mx-auto flex w-full max-w-[96rem] flex-1 flex-col gap-5 pt-1 pb-8 ${EDGES}`;
  if (answer === null) return trouble === null ? <Pending className={className} /> : <main className={className}><Trouble onRetry={again}>{trouble}</Trouble></main>;

  const { working, releases } = answer;
  const running = releases.find((r) => r.state === 'running');
  // 没有点开哪一个的，先看接下来该做的：先把复核做完，再启用，再提交
  const next = releases.find((r) => r.state === 'in_review') ?? releases.find((r) => r.state === 'ready' && r.id > (running?.id ?? 0));
  const open = name ?? (next ? String(next.id) : working.length > 0 ? WORKING : String(running?.id ?? releases[0]?.id));
  const summary = releases.find((r) => String(r.id) === open);
  const menu = <All open={open} {...answer} />;
  return (
    <main key={open} className={className}>
      {trouble !== null && <Trouble onRetry={again}>{trouble}</Trouble>}
      {open === WORKING ? <Working changes={working} menu={menu} waiting={waiting} operator={operator} onSubmitted={(id) => { again(); onChanged(); location.hash = releaseAt(id); }} />
        : summary ? <Release summary={summary} releases={releases} menu={menu} operator={operator} onReviewed={() => { again(); onChanged(); }} onActivated={(now) => { put(now); onActivated(); }} />
        : <><Top title={`发布 ${open}`} menu={menu} /><None>没有这个发布</None></>}
    </main>
  );
}

const None = ({ children }: { children: string }) => <Empty><EmptyHeader><EmptyTitle>{children}</EmptyTitle></EmptyHeader></Empty>;

const Top = ({ title, note, menu }: { title: string; note?: string; menu: ReactNode }) => (
  <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
    <h1 className="font-heading text-[clamp(1.625rem,6vw,2.125rem)] leading-[1.5]">{title}</h1>
    <div className="flex items-center gap-x-5 max-sm:w-full max-sm:justify-between"><p className="text-[0.9375rem] leading-6 text-muted-foreground">{note}</p>{menu}</div>
  </div>
);

/** 全部发布，和工作目录里还没有提交的改动。 */
const All = ({ open, working, releases }: { open: string } & Releases) => (
  <DropdownMenu>
    <DropdownMenuTrigger render={<Button variant="line" size="lg" className="font-normal" />}>全部发布<ChevronDown data-icon="inline-end" /></DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-auto min-w-72" sideOffset={8}>
      {[...(working.length > 0 ? [{ name: WORKING, label: '还没有提交', side: `${working.length} 处`, time: null }] : []),
        ...releases.map((r) => ({ name: String(r.id), label: `发布 ${r.id}`, side: RELEASE_STATES[r.state], time: timeOf(r.created_at) }))].map(({ name, label, side, time }) => (
        <DropdownMenuItem key={name} className="min-h-11" aria-current={name === open ? 'page' : undefined} render={<a href={`#/releases/${name}`} />}>
          {label}<span className="text-xs font-normal text-muted-foreground">{side}</span><span className="ml-auto pl-4 text-xs font-normal text-muted-foreground">{time}</span><Check className={name === open ? '' : 'invisible'} />
        </DropdownMenuItem>
      ))}
    </DropdownMenuContent>
  </DropdownMenu>
);

/** 左边是改动，右边是合计和能做的事。 */
const Columns = ({ children, aside }: { children: ReactNode; aside: ReactNode }) => (
  <div className="grid items-start gap-x-14 gap-y-9 lg:grid-cols-[minmax(0,1fr)_16.5rem]"><div className="flex min-w-0 flex-col gap-5">{children}</div><aside className="flex min-w-0 flex-col gap-7">{aside}</aside></div>
);
/** 一节的标题，下面一道横线。 */
const LINED = `border-b border-foreground pb-2 font-medium text-muted-foreground ${SMALL}`;

/** 工作目录里改了、还没有提交的。 */
function Working({ changes, menu, waiting, operator, onSubmitted }: { changes: ReleaseChange[]; menu: ReactNode; waiting: boolean; operator: Operator; onSubmitted: (id: number) => void }) {
  const { busy, refused, run } = useDoing();
  const problems = (refused?.answer as Partial<RefusedFiles> | null)?.problems;
  if (changes.length === 0) return <><Top title="还没有提交" menu={menu} /><None>没有还没提交的改动</None></>;
  return (
    <>
      <Top title={`${changes.length} 处改动还没有提交`} menu={menu} />
      <Columns aside={
        <section>
          <h2 className={LINED}>新的发布</h2>
          <Button variant="brand" size="xl" className="mt-4 shadow-none!" disabled={busy !== null || waiting} onClick={() => void run('submit', () => post<ReleaseDetail>('/api/releases', { operator_id: operator.id }), ({ id }) => onSubmitted(id))}>{busy ? '正在检查、算人数' : '提交复核'}</Button>
        </section>
      }>
        {refused && (
          <div role="alert" className="rounded-3xl bg-destructive/10 px-5 py-4 text-sm">
            <p className="font-medium wrap-anywhere text-destructive">{refused.message}</p>
            {problems && <ul className="mt-3 flex flex-col gap-3">{problems.map((p, i) => <li key={i}>{p.message}<span className="mt-0.5 block text-xs text-muted-foreground">{p.file}{p.line !== null && ` 第 ${p.line} 行`}</span></li>)}</ul>}
          </div>
        )}
        <section className="border-t border-foreground"><Table changes={changes} next={null} busy={null} onReview={null} /></section>
      </Columns>
    </>
  );
}

function Release({ summary, releases, menu, operator, onReviewed, onActivated }: { summary: ReleaseSummary; releases: ReleaseSummary[]; menu: ReactNode; operator: Operator; onReviewed: () => void; onActivated: (now: Releases) => void }) {
  const { id, state, created_by: by, reviewed_by: reviewer, created_at: at } = summary;
  const { answer, trouble, again, put } = useLatest<ReleaseDetail>(`/api/releases/${id}`);
  const { busy, refused, run } = useDoing();
  const changes = answer?.changes ?? [];
  const { moving, quiet } = split(changes);
  const isOpen = state === 'in_review' || state === 'returned';
  const isMine = by === operator.name;
  const running = releases.find((r) => r.state === 'running');
  const isNewer = id > (running?.id ?? 0);
  const next = nextOf({ changes, state, isMine, isNewer });
  const canReview = isOpen && !isMine;
  const reviewed = (now: ReleaseDetail) => { put(now); onReviewed(); };
  const review = (change: string, verdict: Verdict) => void run(change, () => post<ReleaseDetail>(`/api/releases/${id}/reviews`, { operator_id: operator.id, change_id: change, ...verdict }), reviewed);
  const passRest = () => void run('rest', () => post<ReleaseDetail>(`/api/releases/${id}/pass-rest`, { operator_id: operator.id }), reviewed);
  const activate = () => void run('activate', () => post<Releases>(`/api/releases/${id}/activate`, { operator_id: operator.id }), onActivated);
  const reviewing = { next, busy, onReview: canReview ? review : null };

  const rest = quiet.filter((c) => c.review === null).length; // 还没有表态的，退回的不算
  const isAllPassed = quiet.every((c) => c.review?.verdict === 'passed');
  const moved = answer?.counts?.filter((c) => c.added + c.removed > 0 && !changes.some((x) => x.moves?.includes(c.campaign))) ?? [];
  const left = changes.filter((c) => c.review?.verdict !== 'passed').length;
  const returned = changes.filter((c) => c.review?.verdict === 'returned');
  const says = state === 'running' ? '正在运行'
    : returned.length > 0 ? `${returned.length === 1 ? returned[0]!.title : `${returned.length} 处`}退回给${by}了`
    : isOpen && left > 0 ? `还有 ${left} 处没有通过${isMine ? '，要由另一个人复核' : ''}`
    : changes.length > 0 ? `${changes.length} 处都通过了` : '能启用';
  const previous = releases.filter((r) => r.state === 'ready' && r.id < id).toSorted((a, b) => b.id - a.id)[0];
  return (
    <>
      <Top title={titleOf(id, changes)} note={[by && `${by}提交`, answer?.against != null && `和发布 ${answer.against} 比`].filter(Boolean).join('，')} menu={menu} />
      {trouble !== null ? <Trouble onRetry={again}>{trouble}</Trouble> : answer === null ? <Pending className="h-80" /> : (
        <Columns aside={
          <>
            {answer.counts && <Total counts={answer.counts} />}
            <section aria-live="polite">
              <h2 className={LINED}>发布 {id}</h2>
              <p className="mt-3 leading-6.5 text-balance">{says}</p>
              <p className="mb-4 text-sm leading-5.5 text-muted-foreground">{timeOf(at)}{reviewer && `，${reviewer}复核`}{answer.counts === null && '，没有算过人数'}</p>
              {/* 回滚先过去看那个发布，再在那里点，免得连点两下，刚启用又回滚了 */}
              {state === 'running' ? previous && <Button variant="line" size="xl" className="border-foreground" nativeButton={false} render={<a href={releaseAt(previous.id)} />}>回滚到发布 {previous.id}<ArrowRight data-icon="inline-end" /></Button>
                : <Button size="xl" variant={next === 'activate' ? 'brand' : 'line'} className={`shadow-none! ${state === 'ready' && next === null ? 'border-foreground' : ''}`} disabled={state !== 'ready' || busy !== null} onClick={activate}>{busy === 'activate' ? '正在切换' : isNewer ? '启用' : '回滚到这个发布'}</Button>}
              {refused && <Failed>{refused.message}</Failed>}
            </section>
          </>
        }>
          {changes.length === 0 && <p className={`border-b border-foreground pb-2 ${SMALL} text-muted-foreground`}>没有改动</p>}
          {moved.length > 0 && <section><h2 className={LINED}>人数变了的 {moved.length} 个活动</h2><div className="-mt-px"><Moved names={moved.map((c) => c.campaign)} detail={answer} /></div></section>}
          {moving.length > 0 && (
            <section>
              <h2 className={LINED}>{moving.some((c) => c.moves === null) ? '改动' : '会动到人的'} {moving.length} 处</h2>
              {moving.map((c) => <Moving key={c.id} change={c} detail={answer} {...reviewing} />)}
            </section>
          )}
          {quiet.length > 0 && (
            <section>
              <div className="flex min-h-13 items-center justify-between gap-4 border-b border-foreground">
                <h2 className={`font-medium text-muted-foreground ${SMALL}`}>不动到人的 {quiet.length} 处</h2>
                {canReview && (rest > 0 || isAllPassed) && (
                  <Button size="pill" variant={rest === 0 ? 'default' : next === 'rest' ? 'brand' : 'line'} className={`min-w-31 shadow-none! disabled:opacity-100 ${rest > 0 && next !== 'rest' ? 'border-foreground' : ''}`} disabled={busy !== null || rest === 0} onClick={passRest}>
                    {rest === 0 ? `${quiet.length} 处已通过` : rest === quiet.length ? (rest === 1 ? '通过' : '一起通过') : `其余 ${rest} 处通过`}
                  </Button>
                )}
              </div>
              <Table changes={quiet} {...reviewing} />
            </section>
          )}
        </Columns>
      )}
    </>
  );
}

/** 全部活动能联系的合计。 */
function Total({ counts }: { counts: CountChange[] }) {
  const [before, after] = [counts.reduce((sum, c) => sum + c.before, 0), counts.reduce((sum, c) => sum + c.after, 0)];
  return (
    <section>
      <h2 className={LINED}>{counts.length} 个活动，能联系的合计</h2>
      <p className="mt-3 font-heading text-[2.125rem] leading-12">{count(after)}</p>
      <p className="text-sm leading-5.5 text-muted-foreground">人次，{before === after ? '和原来一样' : `原来 ${count(before)}，${after > before ? '多' : '少'} ${count(Math.abs(after - before))}`}</p>
    </section>
  );
}
