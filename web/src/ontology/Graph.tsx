// 关系图，三列：客户、记录、产品和活动，见 layout.ts。选中的是橙色，连着它的线变深变粗，说法从它那一头读。
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Ontology, OntologyRelation } from '../../../src/api.ts';
import type { Term } from './Details.tsx';
import { layoutOf, PILL, type Point } from './layout.ts';
import { count, FOCUS, RULED } from './parts.tsx';
import { labelIn, termAt } from './places.ts';

/** 图照放它的地方有多宽来摆。太窄的左右滚。 */
export function useWidth(): [RefObject<HTMLDivElement | null>, number] {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry!.contentRect.width)));
    setWidth(Math.floor(box.current!.getBoundingClientRect().width));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  return [box, width];
}

/** 横平竖直的线。深的后画，压在淡的上面。 */
export const Lines = ({ width, height, lines }: { width: number; height: number; lines: { points: Point[]; isDark: boolean; isDashed?: boolean }[] }) => (
  <svg aria-hidden width={width} height={height} className="pointer-events-none absolute top-0 left-0" fill="none" shapeRendering="crispEdges">
    {lines.toSorted((a, b) => Number(a.isDark) - Number(b.isDark)).map(({ points, isDark, isDashed }) => {
      const at = points.map((p) => `${p.x},${p.y}`).join(' ');
      return <polyline key={at} points={at} className={isDark ? 'stroke-foreground' : 'stroke-rule'} strokeWidth={isDark ? 2 : 1} strokeDasharray={isDashed ? '4 3' : undefined} />;
    })}
  </svg>
);

/** 图上点亮哪一样：属性点亮它的类，策略和活动点亮它们归的那一类。 */
export const litBy = (open: Term | null): string | null => {
  switch (open?.kind) {
    case undefined: return null;
    case 'class': case 'relation': return open.term.name;
    case 'property': return open.term.of;
    case 'policy': return 'Policy';
    case 'campaign': return open.term.class;
  }
};

export function Graph({ ontology, lit, className }: { ontology: Ontology; lit: string | null; className: string }) {
  const [box, width] = useWidth();
  const layout = useMemo(() => layoutOf(ontology, width), [ontology, width]);
  const relation = ontology.relations.find((r) => r.name === lit);
  const isLit = (w: (typeof layout)['wires'][number]) => (relation ? w.relations.some((r) => r.name === lit || r.inverse === lit) : lit !== null && (w.from === lit || w.to === lit));
  const near = new Set([...layout.wires.filter(isLit).flatMap((w) => [w.from, w.to]), ...(relation ? [relation.of, relation.to] : [])]);
  /** 有正反两个说法的，从选中的那一头读。 */
  const told = (r: OntologyRelation) => (r.inverse !== null && (lit === r.to || lit === r.inverse) ? r.inverse : r.name);
  return (
    <div ref={box} className={`overflow-x-auto ${className}`}>
      {width > 0 && (
        <div className="relative" style={{ width: layout.width, height: layout.height }}>
          {layout.columns.map(({ title, x, width }) => <h2 key={title} className={`absolute top-0 font-medium ${RULED}`} style={{ left: x, width }}>{title}</h2>)}
          <Lines width={layout.width} height={layout.height} lines={layout.wires.map((w) => ({ points: w.points, isDark: isLit(w), isDashed: w.derived }))} />
          {layout.wires.map((w) => w.at && (
            <p key={`${w.from}/${w.to}/${w.derived}`} className={`absolute truncate text-[0.8125rem] leading-4.5 ${isLit(w) ? 'font-medium' : 'text-muted-foreground'}`}
              style={{ top: w.at.y, maxWidth: w.at.width, left: w.at.x, translate: { left: 0, center: '-50%', right: '-100%' }[w.at.align] }}>
              {w.derived && '由规则推出：'}{w.relations.map((r, i) => {
                const name = told(r);
                return <span key={r.name}>{i > 0 && '、'}<a href={termAt(name)} aria-current={name === lit ? 'true' : undefined} className={`rounded-full ${FOCUS} ${name === lit ? '-mx-2 bg-brand px-2 text-brand-foreground' : 'hover:text-foreground'}`}>{labelIn(ontology, name)}</a></span>;
              })}
            </p>
          ))}
          {layout.nodes.map(({ name, x, y, width, root }) => {
            const c = ontology.classes.find((c) => c.name === name)!;
            const look = name === lit ? 'border-brand bg-brand text-brand-foreground' : near.has(name) ? 'border-foreground bg-card' : root ? 'border-rule bg-background hover:border-foreground' : 'border-transparent hover:bg-muted/60';
            return (
              <a key={name} href={termAt(name)} aria-current={name === lit ? 'true' : undefined} style={{ left: x, top: y - PILL / 2, width, height: PILL }}
                className={`absolute flex items-center gap-1.5 rounded-full border px-[11px] text-sm transition-colors ${FOCUS} ${look} ${root || near.has(name) || name === lit ? 'font-medium' : ''}`}>
                <span className="min-w-0 flex-1 truncate">{c.label}</span><span className="text-[0.8125rem] font-normal whitespace-nowrap">{count(c.count)} {c.unit}</span>
              </a>
            );
          })}
        </div>
      )}
    </div>
  );
}
