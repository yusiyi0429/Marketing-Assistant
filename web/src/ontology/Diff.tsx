// 文件里改了哪几行。去掉的划掉，加上的加重，不靠颜色分。
import type { ReactNode } from 'react';
import type { WritePlan } from '../../../src/api.ts';
import { aligned, type Mark } from '../../../src/line-diff.ts';
import { changedIn } from './edits.ts';

const NEAR = 2;
const SIGNS: Record<Mark, string> = { same: ' ', gone: '−', come: '+' };
const LOOKS: Record<Mark, string> = { same: 'text-muted-foreground', gone: 'text-muted-foreground line-through decoration-muted-foreground/60', come: 'bg-foreground/7 font-medium' };

const Row = ({ mark, text }: { mark: Mark; text: string }) => (
  <span className={`-mx-2 block rounded-sm px-2 pl-[calc(--spacing(2)+2ch)] -indent-[2ch] ${LOOKS[mark]}`}><span aria-label={{ same: undefined, gone: '去掉', come: '加上' }[mark]}>{SIGNS[mark]}</span> {text}{'\n'}</span>
);
const Lines = ({ children }: { children: ReactNode }) => <pre className="font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap">{children}</pre>;

/** 要写的几处，写明在文件的第几行。 */
export const Hunks = ({ files }: { files: WritePlan['files'] }) => (
  <ul className="flex flex-col gap-3">
    {files.map(({ file, hunks }) => (
      <li key={file} className="rounded-3xl bg-muted/60 px-5 py-4">
        <p className="text-xs text-muted-foreground wrap-anywhere">{file}</p>
        {hunks.map(({ line, removed, added }) => (
          <div key={line} className="mt-2.5">
            {hunks.length > 1 && <p className="mb-0.5 text-xs text-muted-foreground">第 {line} 行</p>}
            <Lines>{removed.map((text, i) => <Row key={`-${i}`} mark="gone" text={text} />)}{added.map((text, i) => <Row key={`+${i}`} mark="come" text={text} />)}</Lines>
          </div>
        ))}
      </li>
    ))}
  </ul>
);

/** 要写的几行，一行只划掉变了的那几个字。前后行数不一样的，照原样一行一行列。 */
export const Edits = ({ files }: { files: WritePlan['files'] }) => (
  <div className="flex flex-col gap-2.5 bg-card px-4 py-3.5 font-mono text-[0.8125rem] leading-5.5 wrap-anywhere">
    {files.map(({ file, hunks }) => (
      <div key={file}>
        <p className="text-muted-foreground">{file}{hunks.length === 1 && ` 第 ${hunks[0]!.line} 行`}</p>
        {hunks.map(({ line, removed, added }) => (removed.length === added.length
          ? removed.map((text, i) => { const { head, gone, come, tail } = changedIn(text.trim(), added[i]!.trim()); return <p key={`${line}/${i}`}>{head}{gone && <><s className="text-muted-foreground">{gone}</s> </>}{come}{tail}</p>; })
          : <Lines key={line}>{removed.map((text, i) => <Row key={`-${i}`} mark="gone" text={text} />)}{added.map((text, i) => <Row key={`+${i}`} mark="come" text={text} />)}</Lines>))}
      </div>
    ))}
  </div>
);
/** 一处定义的前后对照。没有变的只留旁边两行。 */
export function Diff({ before, after }: { before: string | null; after: string | null }) {
  const linesOf = (text: string | null) => (text === null ? [] : text.split('\n').map((line) => ({ text: line })));
  const rows = aligned(linesOf(before), linesOf(after));
  const near = rows.map((_, i) => rows.slice(Math.max(0, i - NEAR), i + NEAR + 1).some((r) => r.mark !== 'same'));
  return (
    <Lines>
      {rows.map(({ mark, line }, i) => (near[i]
        ? <Row key={i} mark={mark} text={line.text} />
        : near[i - 1] || i === 0 ? <span key={i} className="block text-muted-foreground">⋯{'\n'}</span> : null))}
    </Lines>
  );
}
