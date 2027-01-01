// 抽取页：左边是候选，按来源分组；中间是这一条和采纳后要写的几行；右边是出处，文档来的标出那一句。处置完一起写进文件。见实施计划第 12.5 节。
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, CircleDashed, FileCheck, FilePen, Merge, RotateCw, TriangleAlert, Undo2, X } from 'lucide-react';
import { REJECT_REASONS, type Adoption, type AdoptionPreview, type CandidateSource, type Disposal, type Extracted, type Operator, type PendingChange, type RejectReason, type ReviewedCandidate, type Ruling, type WritePlan, type WrittenFiles } from '../../../src/api.ts';
import { Badge } from '#ui/badge';
import { Button } from '#ui/button';
import { Card } from '#ui/card';
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from '#ui/empty';
import { Input } from '#ui/input';
import { Kbd } from '#ui/kbd';
import { Textarea } from '#ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '#ui/toggle-group';
import { EDGES } from '../Header.tsx';
import { get, post } from '../http.ts';
import { useLatest } from '../latest.ts';
import { useDoing } from './doing.ts';
import { Hunks } from './Diff.tsx';
import { Field, TermPicker } from './fields.tsx';
import { Failed, FOCUS, Part, Pending, Point, Points, Sheet, timeOf, Title, Trouble, useTitle } from './parts.tsx';
import { candidateAt, editAt, WRITING } from './places.ts';

const SOURCES: Record<CandidateSource, string> = { documents: '活动文档', rules: '现有口径', tables: '表结构' };
const KINDS: Record<ReviewedCandidate['kind'], string> = {
  class: '类', subclass: '下级类', property: '属性', relation: '关系', inverse: '反方向', derived: '换算', segment: '客群', function: '函数', synonym: '同义词',
};
/** 已经用上的英文名看着和代码一样。 */
const nameOf = (c: ReviewedCandidate) => {
  const { label, name } = c.ruling.status === 'adopted' ? c.ruling.adoption : c.proposed;
  return label || name;
};
const isWaiting = ({ ruling: r }: ReviewedCandidate) => (r.status === 'adopted' || r.status === 'merged') && !r.written;

type Page = { answer: Extracted; operator: Operator; put: (answer: Extracted) => void };

export function ExtractionPage({ operator, name, onChanged }: { operator: Operator; name: string | null; onChanged: () => void }) {
  const { answer, trouble, again, put: keep } = useLatest<Extracted>('/api/extraction');
  const put = (now: Extracted) => { keep(now); onChanged(); };
  const nav = useRef<HTMLElement>(null);
  const { busy, refused, run } = useDoing();
  // 照左边从上到下的先后
  const groups = (Object.keys(SOURCES) as CandidateSource[]).map((source) => ({ source, own: answer?.candidates.filter((c) => c.source === source) ?? [] })).filter((g) => g.own.length > 0);
  const all = groups.flatMap((g) => g.own);
  const open = name ?? all.find((c) => c.ruling.status === 'pending')?.id ?? all[0]?.id ?? null; // 宽屏右边不空着
  const picked = all.find((c) => c.id === open);
  useTitle(name === null ? '抽取' : name === WRITING ? '写进文件' : picked ? nameOf(picked) : null);
  useEffect(() => { void nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }); }, [open]);

  if (answer === null) return trouble === null ? <Pending className={`mx-auto w-full max-w-[96rem] flex-1 pb-4 md:pb-6 ${EDGES}`} /> : <div className="mx-auto px-6"><Trouble onRetry={again}>{trouble}</Trouble></div>;
  const page: Page = { answer, operator, put };
  const refresh = () => void run('refresh', () => post<Extracted>('/api/extraction/refresh', { operator_id: operator.id }), put);
  if (all.length + answer.changes.length === 0 && name !== WRITING) return (
    <Empty><EmptyHeader><EmptyTitle>还没有抽取过</EmptyTitle></EmptyHeader><EmptyContent><Button onClick={refresh} disabled={busy !== null}>{busy ? '正在抽取' : '抽取'}</Button>{refused && <Failed>{refused.message}</Failed>}</EmptyContent></Empty>
  );

  const waiting = all.filter(isWaiting).length + answer.changes.length;
  // 能整批采纳的：表结构来的，有中文名，名字不撞
  const easy = all.filter((c) => c.source === 'tables' && c.ruling.status === 'pending' && c.blocked === null && c.proposed.label !== '' && !answer.terms.some((t) => t.name === c.proposed.name));
  const last = answer.extracted_at.tables;
  /** 处置完一条，接着看下一条还没有处置的，到底了从头找。 */
  const next = (now: Extracted, id: string) => {
    put(now);
    const at = all.findIndex((c) => c.id === id);
    const left = [...all.slice(at + 1), ...all.slice(0, at)].find((c) => now.candidates.some((x) => x.id === c.id && x.ruling.status === 'pending'));
    if (left) location.hash = candidateAt(left.id);
  };
  return (
    <main className={`mx-auto grid w-full max-w-[96rem] flex-1 gap-6 pb-4 md:pb-6 lg:min-h-0 lg:grid-cols-[16.5rem_minmax(0,1fr)] xl:grid-cols-[19rem_minmax(0,1fr)] ${EDGES}`}>
      <div className={`flex min-h-0 flex-col gap-3 ${name !== null ? 'max-lg:hidden' : ''}`}>
        <nav ref={nav} aria-label="候选" className="-m-2 min-h-0 flex-1 overflow-y-auto p-2">
          {groups.map(({ source, own }) => (
            <section key={source} className="mb-3">
              <h2 className="flex h-8 items-center px-4 text-xs font-medium text-muted-foreground">
                {SOURCES[source]}<span className="ml-auto font-normal">{own.filter((c) => c.ruling.status === 'pending').length} / {own.length}</span>
              </h2>
              {own.map((c) => {
                const on = c.id === open;
                return (
                  <a key={c.id} href={candidateAt(c.id)} aria-current={on ? 'true' : undefined}
                    className={`flex h-11 items-center gap-3 rounded-full px-4 text-sm font-medium transition-colors lg:h-9 ${FOCUS} ${on ? 'lg:bg-card lg:shadow-md lg:ring-1 lg:shadow-shade/5 lg:ring-foreground/5' : 'hover:bg-muted/60'}`}>
                    <State ruling={c.ruling} /><span className={`truncate ${c.ruling.status === 'rejected' ? 'text-muted-foreground line-through' : ''}`}>{nameOf(c)}</span>
                    <span className="ml-auto text-xs font-normal whitespace-nowrap text-muted-foreground">{KINDS[c.kind]}</span>
                  </a>
                );
              })}
              {source === 'tables' && easy.length > 1 && answer.read_only === null && (
                <Button variant="ghost" size="sm" className="mt-1 ml-1.5 text-muted-foreground" disabled={busy !== null}
                  onClick={() => void run('easy', () => post<Extracted>('/api/extraction/adopt', { operator_id: operator.id, ids: easy.map((c) => c.id) }), put)}><Check data-icon="inline-start" />采纳起好名字的 {easy.length} 条</Button>
              )}
            </section>
          ))}
        </nav>
        {refused && <Failed>{refused.message}</Failed>}
        <div className="flex items-center gap-2 max-lg:sticky max-lg:bottom-0 max-lg:bg-background max-lg:py-3">
          {waiting > 0 && open !== WRITING && <Button size="lg" className="flex-1" nativeButton={false} render={<a href={candidateAt(WRITING)} />}><FilePen data-icon="inline-start" />写进文件 {waiting} 条</Button>}
          <Button variant="secondary" size="lg" className={waiting > 0 && open !== WRITING ? '' : 'flex-1'} disabled={busy !== null} onClick={refresh} title={last === null ? undefined : `上次 ${timeOf(last)}`}>
            <RotateCw data-icon="inline-start" className={busy === 'refresh' ? 'animate-spin' : ''} />{busy === 'refresh' ? '正在抽取' : '重新抽取'}
          </Button>
        </div>
      </div>
      <Card key={open} className={`block min-h-0 gap-0 overflow-y-auto py-0 shadow-xl shadow-shade/5 ${name === null ? 'max-lg:hidden' : ''}`}>
        <Button variant="ghost" size="sm" className="mt-5 ml-4 lg:hidden" nativeButton={false} render={<a href="#/extraction" />}><ArrowLeft data-icon="inline-start" />全部</Button>
        {open === WRITING ? <Writing operator={operator} count={waiting} changes={answer.changes} onChanged={() => { again(); onChanged(); }} />
          : picked ? <Candidate key={picked.ruling.status} c={picked} {...page} onDisposed={(now) => next(now, picked.id)} />
          : <Empty><EmptyHeader><EmptyTitle>没有这条候选</EmptyTitle></EmptyHeader></Empty>}
      </Card>
    </main>
  );
}

function State({ ruling }: { ruling: Ruling }) {
  const Icon = ruling.status === 'pending' ? CircleDashed : ruling.status === 'rejected' ? X : ruling.written ? FileCheck : ruling.status === 'merged' ? Merge : Check;
  return <Icon className={`size-4 shrink-0 ${isDone(ruling) ? 'text-foreground' : 'text-muted-foreground'}`} />;
}
const isDone = (r: Ruling) => r.status === 'adopted' || r.status === 'merged';

// ---------- 一条候选 ----------

function Candidate({ c, answer, operator, put, onDisposed }: Page & { c: ReviewedCandidate; onDisposed: (now: Extracted) => void }) {
  const { ruling, proposed } = c;
  const { busy, refused, run } = useDoing();
  const [asking, setAsking] = useState<'merge' | 'reject' | null>(null);
  const [draft, setDraft] = useState<Adoption>(ruling.status === 'adopted' ? ruling.adoption : proposed);
  const [into, setInto] = useState<string | null>(proposed.parent);
  const isPending = ruling.status === 'pending' && answer.read_only === null;
  const canAdopt = c.kind !== 'synonym' && c.blocked === null;
  const canMerge = c.source === 'documents';
  const labelOf = (name: string) => answer.terms.find((t) => t.name === name)?.label ?? name;

  const dispose = (disposal: Disposal | null) => void run(disposal?.status ?? 'undo', () => post<Extracted>(`/api/extraction/candidates/${encodeURIComponent(c.id)}/disposal`, { operator_id: operator.id, disposal }), disposal === null ? put : onDisposed);
  const adopt = () => dispose({ status: 'adopted', adoption: draft });

  useEffect(() => {
    if (!isPending) return;
    const press = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || busy !== null || at.closest('input, textarea, [role=listbox]')) return;
      const key = e.key.toLowerCase();
      if (key === 'a' && canAdopt) adopt();
      else if (key === 'm' && canMerge) setAsking('merge');
      else if (key === 'x') setAsking('reject');
      else if (e.key === 'Escape') setAsking(null);
      else return;
      e.preventDefault();
    };
    addEventListener('keydown', press);
    return () => removeEventListener('keydown', press);
  });

  return (
    <Sheet title={nameOf(c)} about={c.definition || null} action={<span className="text-sm text-muted-foreground">{KINDS[c.kind]}</span>} aside={<Origins c={c} />}>
      {[c.blocked, ...c.warnings].filter((text) => text !== null).map((text) => <p key={text} className="mt-4 flex gap-2.5 text-sm"><TriangleAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" />{text}</p>)}
      {ruling.status !== 'pending' ? (
        <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-3xl bg-background px-5 py-4">
          <div className="min-w-0">
            <p className="font-medium">{ruling.status === 'adopted' ? `采纳为${ruling.adoption.label}（${ruling.adoption.name}）` : ruling.status === 'merged' ? `合并到${labelOf(ruling.into)}` : `驳回，${REJECT_REASONS[ruling.reason]}`}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{ruling.by} {timeOf(ruling.at)}{ruling.written && '，已经写进文件'}</p>
          </div>
          {!ruling.written && answer.read_only === null && <Button variant="secondary" className="ml-auto" disabled={busy !== null} onClick={() => dispose(null)}>改主意</Button>}
        </div>
      ) : (
        <>
          {answer.read_only !== null && <p className="mt-6 text-sm">{answer.read_only}</p>}
          {canAdopt && isPending && <Fields c={c} draft={draft} onChange={setDraft} terms={answer.terms} />}
          {isPending && (
            <div className="mt-7 flex flex-wrap gap-2">
              {canAdopt && <Button size="lg" disabled={busy !== null} onClick={adopt}><Check data-icon="inline-start" />采纳<Key>A</Key></Button>}
              {canMerge && <Button size="lg" variant={canAdopt || asking === 'merge' ? 'secondary' : 'default'} aria-expanded={asking === 'merge'} disabled={busy !== null} onClick={() => setAsking(asking === 'merge' ? null : 'merge')}><Merge data-icon="inline-start" />合并<Key>M</Key></Button>}
              <Button size="lg" variant="secondary" aria-expanded={asking === 'reject'} disabled={busy !== null} onClick={() => setAsking(asking === 'reject' ? null : 'reject')}><X data-icon="inline-start" />驳回<Key>X</Key></Button>
            </div>
          )}
          {isPending && asking === 'merge' && (
            <form className="mt-3 flex animate-in gap-2 duration-200 fade-in slide-in-from-top-1" onSubmit={(e) => { e.preventDefault(); if (into !== null) dispose({ status: 'merged', into }); }}>
              <TermPicker autoFocus label="合并到" terms={answer.terms} value={into} onChange={setInto} className="flex-1" />
              <Button type="submit" size="lg" disabled={into === null || busy !== null}>加成同义词</Button>
            </form>
          )}
          {isPending && asking === 'reject' && (
            <ToggleGroup aria-label="驳回的原因" value={[]} disabled={busy !== null} className="mt-3 animate-in flex-wrap gap-2 duration-200 fade-in slide-in-from-top-1" onValueChange={([reason]) => { if (reason) dispose({ status: 'rejected', reason: reason as RejectReason }); }}>
              {Object.entries(REJECT_REASONS).map(([key, text], i) => <ToggleGroupItem key={key} value={key} variant="answer" size="lg" autoFocus={i === 0}>{text}</ToggleGroupItem>)}
            </ToggleGroup>
          )}
        </>
      )}
      {refused && <Failed>{refused.message}</Failed>}
      {canAdopt && isPending && <Preview id={c.id} draft={draft} />}
    </Sheet>
  );
}
const Key = ({ children }: { children: string }) => <Kbd className="ml-1 bg-current/12 text-current max-lg:hidden">{children}</Kbd>;

/** 采纳时能改的几样。上级和属于哪个类，只有文档来的和产品小类要选。 */
function Fields({ c, draft, onChange, terms }: { c: ReviewedCandidate; draft: Adoption; onChange: (draft: Adoption) => void; terms: Extracted['terms'] }) {
  const isClass = c.kind === 'class' || c.kind === 'subclass';
  return (
    <div className="mt-6 grid gap-x-3 gap-y-4 sm:grid-cols-2">
      <Field label="中文名"><Input value={draft.label} onChange={(e) => onChange({ ...draft, label: e.target.value })} className="h-11" /></Field>
      <Field label="英文名"><Input value={draft.name} spellCheck={false} autoCapitalize="off" onChange={(e) => onChange({ ...draft, name: e.target.value.trim() })} className="h-11" /></Field>
      <Field label="说明" wide><Textarea value={draft.comment ?? ''} onChange={(e) => onChange({ ...draft, comment: e.target.value || null })} className="min-h-11 py-2.5" /></Field>
      {(c.source === 'documents' || c.kind === 'subclass') && (
        <Field label={isClass ? '上级' : '属于'} wide><TermPicker label={isClass ? '上级' : '属于'} terms={terms.filter((t) => t.kind === 'class')} value={draft.parent} onChange={(parent) => onChange({ ...draft, parent })} canClear={isClass && c.source === 'documents'} /></Field>
      )}
    </div>
  );
}

/** 停下来才去问会写哪几行。新的没到，旧的淡着。 */
function Preview({ id, draft }: { id: string; draft: Adoption }) {
  const [preview, setPreview] = useState<{ of: Adoption; answer: AdoptionPreview } | null>(null);
  useEffect(() => {
    let over = false;
    const asked = setTimeout(() => void post<AdoptionPreview>(`/api/extraction/candidates/${encodeURIComponent(id)}/preview`, { adoption: draft })
      .then((answer) => { if (!over) setPreview({ of: draft, answer }); }, () => {}), preview === null ? 0 : 250); // 取不到就不画，采纳时会说为什么
    return () => { over = true; clearTimeout(asked); };
  }, [id, draft]);
  if (preview === null) return null;
  const { refused, files } = preview.answer;
  return (
    <div className={`transition-opacity ${preview.of === draft ? '' : 'opacity-40 delay-300'}`}>
      <Part title="会写的几行">{refused !== null ? <p className="mt-2 text-sm">{refused}</p> : <div className="mt-3"><Hunks files={files} /></div>}</Part>
    </div>
  );
}

// ---------- 出处 ----------

let asked: Promise<Record<string, string>> | null = null;
/** 活动文档的全文，打开页面以来只取一次。取不到的下次再取。 */
const documents = () => (asked ??= get<Record<string, string>>('/api/extraction/documents').catch((e: unknown) => { asked = null; throw e; }));

function Origins({ c }: { c: ReviewedCandidate }) {
  return (
    <>
      {c.data !== null && <Part title="数据"><p className="mt-1.5 text-sm leading-relaxed">{c.data}</p></Part>}
      <Part title="口径"><p className="mt-1.5 text-sm leading-relaxed">{c.rules}</p></Part>
      {c.source === 'documents' ? <Quoted places={c.places} /> : (
        <Part title="出处"><Points>{c.places.map(({ file, line }, i) => <Point key={i} text={`${file}${line === null ? '' : ` 第 ${line} 行`}`} />)}</Points></Part>
      )}
    </>
  );
}

/** 文档原文，标出那一句。几份文档都写了的，一份一份看。 */
function Quoted({ places }: { places: ReviewedCandidate['places'] }) {
  const [texts, setTexts] = useState<Record<string, string> | null>(null);
  const [at, setAt] = useState(0);
  useEffect(() => { void documents().then(setTexts, () => {}); }, []);
  const { file, quote } = places[at]!;
  const text = texts?.[file];
  const titleOf = (path: string) => /^# (.+?)(?:活动)?(?:方案)?$/m.exec(texts?.[path] ?? '')?.[1] ?? path.replace(/^.*\//, '');
  return (
    <Part title={places.length > 1 ? `${places.length} 份文档` : '文档'}>
      {places.length > 1 && (
        <ToggleGroup aria-label="文档" value={[String(at)]} onValueChange={([picked]) => { if (picked !== undefined) setAt(Number(picked)); }} className="mt-2 flex-wrap gap-1.5">
          {places.map((p, i) => <ToggleGroupItem key={p.file} value={String(i)} size="sm" className="bg-card text-xs aria-pressed:bg-primary aria-pressed:text-primary-foreground">{titleOf(p.file)}</ToggleGroupItem>)}
        </ToggleGroup>
      )}
      {text === undefined || quote === null ? <blockquote className="mt-3 text-sm leading-relaxed">{quote}</blockquote> : <Marked key={file} text={text} quote={quote} />}
      <p className="mt-3 text-xs text-muted-foreground wrap-anywhere">{file}</p>
    </Part>
  );
}

/** 打开就停在那一句。原句里的空白和换行多少不算；标题的井号、引用的尖括号不显示。 */
function Marked({ text, quote }: { text: string; quote: string }) {
  const box = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLElement>(null);
  useEffect(() => { // 只滚这一块，不带着整张卡一起滚
    if (box.current && mark.current) box.current.scrollTop = mark.current.offsetTop - (box.current.clientHeight - mark.current.offsetHeight) / 2;
  }, []);
  const plain = text.replace(/^(?:#+|>) ?/gm, '').trim();
  const found = new RegExp([...quote.replace(/\s+/g, '')].map((ch) => ch.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')).join('\\s*')).exec(plain);
  const [before, said, after] = found ? [plain.slice(0, found.index), found[0], plain.slice(found.index + found[0].length)] : [plain, '', ''];
  return (
    <div ref={box} tabIndex={0} className={`relative mt-3 max-h-[26rem] scroll-fade-y overflow-y-auto rounded-2xl text-sm leading-relaxed whitespace-pre-line text-muted-foreground xl:max-h-[max(16rem,calc(100dvh-24rem))] ${FOCUS}`}>
      {before}{said && <mark ref={mark} className="rounded-sm bg-brand-soft box-decoration-clone px-0.5 py-0.5 font-medium text-foreground">{said}</mark>}{after}
    </div>
  );
}

// ---------- 写进文件 ----------

function Writing({ operator, count, changes, onChanged }: { operator: Operator; count: number; changes: PendingChange[]; onChanged: () => void }) {
  const [plan, setPlan] = useState<WritePlan | null>(null);
  const [done, setDone] = useState<{ files: string[]; after: string[] } | null>(null);
  const { busy, refused, run } = useDoing();
  const look = () => void run('plan', () => post<WritePlan>('/api/extraction/plan', { operator_id: operator.id }), setPlan);
  useEffect(() => { if (count > 0) look(); }, [count]); // 撤回一条，计划就要重新算
  const write = () => run('write', () => post<WrittenFiles>('/api/extraction/write', { operator_id: operator.id, token: plan!.token }), ({ files }) => { setDone({ files, after: plan!.after }); onChanged(); });
  const withdraw = ({ target }: PendingChange) => void run(target, () => post(`/api/changes/${encodeURIComponent(target)}`, { operator_id: operator.id, definition: null }), onChanged);

  if (done) return (
    <div className="mx-auto max-w-4xl animate-in px-6 py-6 duration-300 fade-in md:px-9 md:py-8">
      <Title action={<Button size="lg" nativeButton={false} render={<a href="#/releases/working" />}>去提交发布<ArrowRight data-icon="inline-end" /></Button>}>写进了 {done.files.length} 个文件</Title>
      <Points>{done.files.map((file) => <Point key={file} text={file} />)}</Points>
      {done.after.length > 0 && <Part title="还要做"><Points>{done.after.map((text) => <Point key={text} text={text} />)}</Points></Part>}
    </div>
  );
  if (count === 0) return <Empty><EmptyHeader><EmptyTitle>没有要写的</EmptyTitle></EmptyHeader></Empty>;
  const stale = refused !== null && plan !== null;
  return (
    <div className="mx-auto max-w-4xl animate-in px-6 py-6 duration-300 fade-in md:px-9 md:py-8">
      <Title action={plan && (stale ? <Button size="lg" variant="secondary" disabled={busy !== null} onClick={look}>重新看</Button>
        : <Button size="lg" disabled={busy !== null || plan.problems.length > 0 || plan.files.length === 0} onClick={() => void write()}><FilePen data-icon="inline-start" />{busy === 'write' ? '正在写' : '写进文件'}</Button>)}>{count} 条要写</Title>
      {refused && <Failed>{refused.message}</Failed>}
      {refused && plan === null && <Button variant="outline" size="sm" className="mt-4" onClick={look}>重试</Button>}
      {plan === null ? refused === null && <Pending className="mt-7 h-80" /> : (
        <div className={busy === 'plan' ? 'opacity-40' : ''}>
          {plan.problems.length > 0 && <Failed>{plan.problems.join('\n')}</Failed>}
          {changes.length > 0 && (
            <Part title={`改了 ${changes.length} 条定义`}>
              <ul className="mt-2 flex flex-col">
                {changes.map((c) => (
                  <li key={c.target} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 text-sm">
                    <a href={editAt(c.target, c.name)} className={`rounded-full font-medium underline decoration-border underline-offset-4 hover:decoration-current ${FOCUS}`}>{c.title}</a>
                    <span className={`text-xs ${c.stale ? 'text-destructive' : 'text-muted-foreground'}`}>{c.stale ? '文件里的原文又变了，这次不写，要重新改' : `${c.by} ${timeOf(c.at)}`}</span>
                    <Button variant="ghost" size="sm" className="ml-auto text-muted-foreground" disabled={busy !== null} onClick={() => withdraw(c)}><Undo2 data-icon="inline-start" />撤回</Button>
                  </li>
                ))}
              </ul>
            </Part>
          )}
          {plan.affected.length > 0 && <Part title={`${plan.affected.length} 个活动的查询会变`}><p className="mt-2.5 flex flex-wrap gap-1.5">{plan.affected.map((label) => <Badge key={label} variant="outline" className="h-6 px-2.5">{label}</Badge>)}</p></Part>}
          <Part title={`改 ${plan.files.length} 个文件`}><div className="mt-3"><Hunks files={plan.files} /></div></Part>
          {plan.after.length > 0 && <Part title="写完还要做"><Points>{plan.after.map((text) => <Point key={text} text={text} />)}</Points></Part>}
        </div>
      )}
    </div>
  );
}
