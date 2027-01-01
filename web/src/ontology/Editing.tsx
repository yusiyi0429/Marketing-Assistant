// 改一条定义：类、属性、关系、取值填表，函数和客群的口径直接改原文，边改边检查。存下以后和候选一起写进文件。见实施计划第 12.5 节。
import { useEffect, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Check, Undo2 } from 'lucide-react';
import { DERIVATION_WORDS, type CheckedDefinition, type Editable, type NewDefinition, type Operator, type TermFields } from '../../../src/api.ts';
import { Button } from '#ui/button';
import { Input } from '#ui/input';
import { Textarea } from '#ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '#ui/toggle-group';
import { get, post } from '../http.ts';
import { Hunks } from './Diff.tsx';
import { useDoing } from './doing.ts';
import { Field, TermPicker } from './fields.tsx';
import { Failed, Part, Pending, Point, Points, timeOf, Trouble, useTitle } from './parts.tsx';
import { candidateAt, WRITING } from './places.ts';

/** back 是改完回到哪里。action 放在“返回”那一行的右边。 */
export function Editing({ target, operator, back, action }: { target: string; operator: Operator; back: string; action?: ReactNode }) {
  const path = `/api/changes/${encodeURIComponent(target)}`;
  const [opened, setOpened] = useState<Editable | null>(null);
  const { refused, run } = useDoing();
  const load = () => void run('open', () => get<Editable>(path), setOpened);
  useEffect(load, [path]);
  useTitle(opened && `改${opened.title}`);
  return (
    <div>
      <div className="flex items-center justify-between"><Button variant="ghost" size="sm" className="-ml-2.5" nativeButton={false} render={<a href={back} />}><ArrowLeft data-icon="inline-start" />返回</Button>{action}</div>
      {opened ? <Form key={opened.change?.at ?? 'none'} opened={opened} path={path} operator={operator} onSaved={(now) => { if (now) setOpened(now); else location.hash = back; }} />
        : refused ? <Trouble onRetry={load}>{refused.message}</Trouble> : <Pending className="mt-5 h-80" />}
    </div>
  );
}

function Form({ opened, path, operator, onSaved }: { opened: Editable; path: string; operator: Operator; onSaved: (now: Editable | null) => void }) {
  const { title, target, definition, parents, drift, change, read_only: readOnly } = opened;
  const [draft, setDraft] = useState<NewDefinition>(definition);
  const checked = useChecked(path, draft);
  const { busy, refused, run } = useDoing();
  const isTouched = JSON.stringify(draft) !== JSON.stringify(definition);
  const save = (next: NewDefinition | null) => void run(next ? 'save' : 'withdraw', () => post<Editable | null>(path, { operator_id: operator.id, definition: next }), onSaved);
  const answer = checked?.answer ?? null;
  const isCurrent = checked?.of === draft;
  const waiting = `transition-opacity ${isCurrent ? '' : 'opacity-40 delay-300'}`; // 新的没到，旧的淡着
  const own = answer?.problems.filter((p) => p.file === target) ?? [];
  const others = answer?.problems.filter((p) => p.file !== target) ?? [];
  return (
    <form className="mt-3" onSubmit={(e) => { e.preventDefault(); if (isTouched && isCurrent && answer!.refused === null) save(draft); }}>
      <h1 className="font-heading text-3xl leading-tight font-semibold text-balance">{title}</h1>
      <p className="mt-1.5 text-sm wrap-anywhere text-muted-foreground">{target}</p>
      {readOnly !== null && <p className="mt-5 text-sm">{readOnly}</p>}
      {change && (
        <div className="mt-5 rounded-3xl bg-muted/60 px-5 py-4 text-sm">
          <p className={change.stale ? 'text-destructive' : ''}>{change.stale ? '文件里的原文又变了，上次改的写不进去，要重新改' : '改好了，还没有写进文件'}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{change.by} {timeOf(change.at)}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {!change.stale && <Button size="sm" nativeButton={false} render={<a href={candidateAt(WRITING)} />}>去写进文件<ArrowRight data-icon="inline-end" /></Button>}
            <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => save(null)}><Undo2 data-icon="inline-start" />撤回</Button>
          </div>
        </div>
      )}
      <fieldset disabled={readOnly !== null} className="min-w-0">
        {'fields' in draft ? <Fields fields={draft.fields} parents={parents} onChange={(fields) => setDraft({ fields })} />
          : 'text' in draft && <Source text={draft.text} marked={new Map((isCurrent ? own : []).map((p) => [p.line, p.message]))} onChange={(text) => setDraft({ text })} />}
      </fieldset>
      {own.length > 0 && <div className={waiting}><Failed>{own.map((p) => `${p.line === null ? '' : `第 ${p.line} 行  `}${p.message}`).join('\n')}</Failed></div>}
      {isTouched && own.length === 0 && answer !== null && answer.refused !== null && <p role="status" className={`mt-5 text-sm ${waiting}`}>{answer.refused}</p>}
      {refused && <Failed>{refused.message}</Failed>}
      {readOnly === null && <div className="mt-6 flex items-center gap-3"><Button type="submit" size="lg" disabled={!isTouched || !isCurrent || answer?.refused !== null || busy !== null}><Check data-icon="inline-start" />{busy === 'save' ? '正在存' : '存下'}</Button>{!isCurrent && <span className="animate-in text-xs text-muted-foreground delay-700 fill-mode-both fade-in">正在检查</span>}</div>}
      {others.length > 0 && <Part title="别的文件也要跟着改，不然写不进去"><Points>{others.map((p, i) => <Point key={i} text={`${p.file}${p.line === null ? '' : ` 第 ${p.line} 行`}`}>{p.message}</Point>)}</Points></Part>}
      {answer !== null && answer.files.length > 0 && own.length === 0 && <div className={waiting}><Part title="会改的几行"><div className="mt-3"><Hunks files={answer.files} /></div></Part></div>}
      {drift.length > 0 && <Part title="文件里已经和正在运行的发布不一样"><div className="mt-3"><Hunks files={drift} /></div></Part>}
    </form>
  );
}

/** 停下来才去检查，first 是头一次等多久。新的没到，留着旧的。检查不了的存不了，说出为什么。draft 是空的就不查。 */
export function useChecked(path: string, draft: NewDefinition | null, first = 0) {
  const [checked, setChecked] = useState<{ of: NewDefinition; answer: CheckedDefinition } | null>(null);
  useEffect(() => {
    if (draft === null) return;
    let over = false;
    const got = (answer: CheckedDefinition) => { if (!over) setChecked({ of: draft, answer }); };
    const asked = setTimeout(() => void post<CheckedDefinition>(`${path}/check`, { definition: draft }).then(got, (e: Error) => got({ refused: e.message, files: [], problems: [], token: '' })), checked === null ? first : 350);
    return () => { over = true; clearTimeout(asked); };
  }, [path, draft]);
  return checked;
}

const YES_NO = [[true, '必填'], [false, '可以是空的']] as const;

function Fields({ fields, parents, onChange }: { fields: TermFields; parents: Editable['parents']; onChange: (fields: TermFields) => void }) {
  const { label, comment, unit, parent, derivation, limits } = fields;
  const [synonyms, setSynonyms] = useState(fields.synonyms.join('、')); // 正在打的顿号要留着
  const put = (own: Partial<TermFields>) => onChange({ ...fields, ...own });
  const range = limits?.range;
  return (
    <div className="mt-6 grid gap-x-3 gap-y-4 sm:grid-cols-2">
      <Field label="中文名" wide><Input value={label} onChange={(e) => put({ label: e.target.value })} className="h-11" /></Field>
      <Field label="同义词，用顿号隔开" wide><Input value={synonyms} onChange={(e) => { setSynonyms(e.target.value); put({ synonyms: e.target.value.split(/[、，,;；]/).map((text) => text.trim()).filter((text) => text !== '') }); }} className="h-11" /></Field>
      <Field label="说明" wide><Textarea value={comment ?? ''} onChange={(e) => put({ comment: e.target.value || null })} className="min-h-11 py-2.5" /></Field>
      {unit !== undefined && <Field label="单位"><Input value={unit ?? ''} onChange={(e) => put({ unit: e.target.value || null })} className="h-11" /></Field>}
      {parents.length > 0 && <Field label="上级" wide><TermPicker label="上级" terms={parents} value={parent ?? null} onChange={(name) => put({ parent: name })} /></Field>}
      {derivation !== undefined && <Picks label="怎么换算" value={derivation} options={Object.entries(DERIVATION_WORDS)} onPick={(by) => put({ derivation: by as NonNullable<TermFields['derivation']> })} />}
      {limits && <Picks label="限制" value={String(limits.required)} options={YES_NO.map(([key, text]) => [String(key), text])} onPick={(key) => put({ limits: { ...limits, required: key === 'true' } })} />}
      {limits && range && (['min', 'max'] as const).map((side) => (
        <Field key={side} label={side === 'min' ? '最小' : '最大'}><NumberInput value={range[side]} onChange={(n) => put({ limits: { ...limits, range: { ...range, [side]: n } } })} /></Field>
      ))}
    </div>
  );
}

const Picks = ({ label, value, options, onPick }: { label: string; value: string; options: (readonly [string, string])[]; onPick: (key: string) => void }) => (
  <div className="sm:col-span-2">
    <p className="mb-1.5 pl-3 text-xs font-medium text-muted-foreground">{label}</p>
    <ToggleGroup aria-label={label} value={[value]} onValueChange={([key]) => { if (key !== undefined) onPick(key as string); }} className="flex-wrap gap-1.5">
      {options.map(([key, text]) => <ToggleGroupItem key={key} value={key} variant="answer">{text}</ToggleGroupItem>)}
    </ToggleGroup>
  </div>
);

/** 空着就是不限。打到一半、还不是数的先不算。 */
function NumberInput({ value, onChange }: { value: number | null; onChange: (n: number | null) => void }) {
  const [text, setText] = useState(value === null ? '' : String(value));
  const isWrong = text.trim() !== '' && !Number.isFinite(Number(text));
  return <Input inputMode="decimal" value={text} aria-invalid={isWrong} className="h-11" onChange={(e) => {
    const next = e.target.value;
    setText(next);
    if (next.trim() === '') onChange(null);
    else if (Number.isFinite(Number(next))) onChange(Number(next));
  }} onBlur={() => { if (isWrong) setText(value === null ? '' : String(value)); }} />;
}

/** 原文。行号在左边，写错的那一行标出来。一行不折，太长的左右滚。 */
function Source({ text, marked, onChange }: { text: string; marked: Map<number | null, string>; onChange: (text: string) => void }) {
  return (
    <div className="mt-6 flex rounded-3xl bg-background py-4 font-mono text-xs leading-6 focus-within:ring-3 focus-within:ring-ring/40">
      <div aria-hidden className="shrink-0 pl-3 text-right text-muted-foreground select-none">
        {text.split('\n').map((_, i) => <div key={i} title={marked.get(i + 1)} className={`min-w-8 rounded-l-full pr-2 pl-2 ${marked.has(i + 1) ? 'bg-destructive font-semibold text-white' : ''}`}>{i + 1}</div>)}
      </div>
      <textarea aria-label="原文" aria-invalid={marked.size > 0} value={text} wrap="off" spellCheck={false} autoCapitalize="off" autoComplete="off" rows={text.split('\n').length}
        onChange={(e) => onChange(e.target.value)} className="min-w-0 flex-1 resize-none overflow-x-auto overflow-y-hidden bg-transparent pr-5 pl-3 leading-6 whitespace-pre outline-none" />
    </div>
  );
}
