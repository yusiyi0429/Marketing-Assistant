// 本体图。位置由 layout.ts 算，这里只管画。点一个类或者一条关系就打开它。
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { cn } from 'cn';
import type { Ontology } from '../../../src/api.ts';
import { HEAD, layoutOf, NAMED } from './layout.ts';
import { count, FOCUS } from './parts.tsx';
import { SUBJECT, termAt } from './places.ts';

/** 图上点亮的：打开着的类，和打开着的关系。 */
export type Lit = { cls: string | null; relation: string | null };

const NODE = `absolute flex items-center transition-[box-shadow,scale,background-color] duration-300 ease-spring ${FOCUS}`;
const PILL_LOOK = `${NODE} h-11 -translate-1/2 justify-center gap-2 rounded-full text-sm font-medium whitespace-nowrap hover:scale-104 active:scale-97`;
const ON = 'ring-3 ring-brand';

export function Graph({ ontology, lit, className }: { ontology: Ontology; lit: Lit; className: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const watch = new ResizeObserver(([entry]) => setSize({ width: Math.floor(entry!.contentRect.width), height: Math.floor(entry!.contentRect.height) }));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  // 窄屏上图是藏着的，宽是 0
  const layout = useMemo(() => (size.width === 0 ? null : layoutOf(ontology, size.width, size.height)), [ontology, size]);

  const classOf = (name: string) => ontology.classes.find((c) => c.name === name)!;
  const inverseOf = (relation: string) => ontology.relations.find((r) => r.name === relation)?.inverse ?? null;
  // 打开的是下级时，上级的线也点亮。客群不算，它有自己的虚线
  const upTo = (name: string | null): string[] => (name === null ? [] : [name, ...(classOf(name).parent === SUBJECT ? [] : upTo(classOf(name).parent))]);
  const family = upTo(lit.cls);
  const isLit = ({ relation, from, to }: { relation: string; from: string; to: string }) =>
    (lit.relation === null ? family.includes(from) || family.includes(to) : relation === lit.relation || inverseOf(relation) === lit.relation);

  const node = (name: string, look: string, style: { left: number; top: number; width?: number }, children: ReactNode) => (
    <a key={name} href={termAt(name)} aria-current={lit.cls === name ? 'true' : undefined} style={style} className={cn(look, lit.cls === name && `border-transparent ${ON}`)}>{children}</a>
  );
  const inside = (name: string) => <>{classOf(name).label}<span className="text-xs font-normal opacity-65">{count(classOf(name).count)}</span></>;

  return (
    <div ref={box} className={`-m-2 overflow-y-auto p-2 ${className}`}>
      {layout && (
        <div role="group" aria-label="类和关系" className="relative animate-in duration-500 fade-in" style={{ height: layout.height }}>
          <svg className="pointer-events-none absolute inset-0 size-full overflow-visible" fill="none" strokeLinecap="round" aria-hidden>
            {layout.members.paths.map((path, i) => (
              <path key={path} d={path} strokeWidth={layout.segments[i]!.name === lit.cls ? 2 : 1.5} strokeDasharray="2 5" className={layout.segments[i]!.name === lit.cls ? 'stroke-foreground' : 'stroke-foreground/30'} />
            ))}
            {layout.lines.map((line) => <path key={line.relation} d={line.path} strokeWidth={isLit(line) ? 2 : 1.5} className={`transition-[stroke] duration-300 ${isLit(line) ? 'stroke-foreground' : 'stroke-foreground/25'}`} />)}
          </svg>
          {layout.segments.length > 0 && <span style={{ left: layout.members.at.x, top: layout.members.at.y }} className="absolute -translate-1/2 bg-background px-1.5 text-xs text-muted-foreground">客群</span>}
          {layout.lines.map((line) => (
            <a key={line.relation} href={termAt(line.relation)} style={{ left: line.at.x, top: line.at.y }} aria-current={line.relation === lit.relation ? 'true' : undefined}
              className={`absolute -translate-1/2 rounded-full bg-background px-1.5 text-xs whitespace-nowrap transition-colors hover:text-foreground ${FOCUS} ${isLit(line) ? 'font-medium' : 'text-muted-foreground'} ${lit.relation !== null && isLit(line) ? `py-0.5 ${ON}` : ''}`}>
              {line.label}
            </a>
          ))}
          {node(layout.subject.name, `${NODE} size-32 -translate-1/2 flex-col justify-center rounded-full bg-primary text-primary-foreground shadow-xl shadow-shade/20 hover:scale-103 active:scale-98`, { left: layout.subject.x, top: layout.subject.y },
            <><span className="font-heading text-xl font-semibold">{classOf(layout.subject.name).label}</span><span className="text-xs opacity-65">{count(classOf(layout.subject.name).count)}</span></>)}
          {layout.segments.map((p) => node(p.name, `${PILL_LOOK} border border-dashed border-foreground/30 bg-background`, { left: p.x, top: p.y, width: p.width }, inside(p.name)))}
          {layout.records.map((p) => node(p.name, `${PILL_LOOK} bg-card shadow-md ring-1 shadow-shade/5 ring-foreground/5`, { left: p.x, top: p.y, width: p.width }, inside(p.name)))}
          {layout.named.pills.length > 0 && <span style={{ left: layout.named.at.x, top: layout.named.at.y }} className="absolute -translate-1/2 text-xs whitespace-nowrap text-muted-foreground">{NAMED}</span>}
          {layout.named.pills.map((p) => node(p.name, `${PILL_LOOK} bg-muted/60 text-muted-foreground hover:text-foreground`, { left: p.x, top: p.y, width: p.width }, classOf(p.name).label))}
          {layout.trees.map((tree) => (
            <div key={tree.name} style={{ left: tree.x, top: tree.y, width: tree.width, height: tree.height }} className="absolute rounded-4xl bg-card px-2 shadow-md ring-1 shadow-shade/5 ring-foreground/5">
              <a href={termAt(tree.name)} aria-current={lit.cls === tree.name ? 'true' : undefined} style={{ height: HEAD - 8 }}
                className={`mt-2 flex items-center justify-between rounded-full px-4 transition-colors hover:bg-muted/60 ${FOCUS} ${lit.cls === tree.name ? ON : ''}`}>
                <span className="font-heading text-base font-semibold">{classOf(tree.name).label}</span>
                <span className="text-xs text-muted-foreground">{classOf(tree.rows[0]!.name).unit}</span>
              </a>
              {tree.rows.map((row) => (
                <a key={row.name} href={termAt(row.name)} aria-current={lit.cls === row.name ? 'true' : undefined} style={{ height: layout.rowHeight, paddingLeft: 16 + row.depth * 22 }}
                  className={`flex items-center justify-between rounded-full pr-4 text-sm transition-colors hover:bg-muted/60 ${FOCUS} ${row.depth === 0 ? 'font-medium' : ''} ${lit.cls === row.name ? ON : ''}`}>
                  <span className="flex items-center gap-2">{row.depth > 0 && <span className="-ml-3.5 h-px w-2.5 bg-foreground/25" />}{classOf(row.name).label}</span>
                  <span className="text-xs font-normal text-muted-foreground">{count(classOf(row.name).count)}</span>
                </a>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
