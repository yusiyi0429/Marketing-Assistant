// 本体页：看关系还是看影响。宽的时候左边是图，右边是打开的那一样；窄的时候先看图，再窄就先看列表，打开了换成详情。
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import type { Ontology, OntologyClass, Operator } from '../../../src/api.ts';
import { Button } from '#ui/button';
import { EDGES } from '../Header.tsx';
import { Details, termOf, Unconnected } from './Details.tsx';
import { Editing } from './Editing.tsx';
import { Graph, litBy } from './Graph.tsx';
import { firstIn, Impact, isInImpact } from './Impact.tsx';
import { sorted } from './layout.ts';
import { Back, count, FOCUS, Missing, RULED, useTitle } from './parts.tsx';
import { impactAt, SUBJECT, termAt, UNCONNECTED, type Place } from './places.ts';

type OntologyPlace = Extract<Place, { page: 'ontology' }>;

/** 放得下图和详情两栏。影响图有五列，要再宽一点才放得下，不够宽时详情贴在下面，见 Impact.tsx。 */
const WIDE = '(min-width: 80rem)';
const GRAPH = '(min-width: 64rem)';
function useMedia(query: string): boolean {
  return useSyncExternalStore((listener) => {
    const media = matchMedia(query);
    media.addEventListener('change', listener);
    return () => media.removeEventListener('change', listener);
  }, () => matchMedia(query).matches);
}

/** 影响图上换一样看，图还在原处，滚到哪里不用动。别的换一样就从头看。 */
export const isStill = (place: Place): boolean => place.page === 'ontology' && place.impact === true && matchMedia(GRAPH).matches;

/** editor 是签入的人，正在改打开的这一样；只是看的是空的。 */
export function OntologyPage({ ontology, place: { name, impact }, editor }: { ontology: Ontology; place: OntologyPlace; editor: Operator | null }) {
  const [wide, isGraph] = [useMedia(WIDE), useMedia(GRAPH)];
  const valued = ontology.properties.find((p) => p.values.some((v) => v.name === name)); // 取值没有自己的一页，看的是它的属性
  const picked = impact ? null : termOf(ontology, valued?.name ?? name);
  const open = picked ?? (wide && name === null ? termOf(ontology, SUBJECT) : null); // 宽屏右边不空着，先放客户
  const isListing = name === UNCONNECTED;
  const unconnected = ontology.classes.filter((c) => !c.connected);
  const before = useRef<string | null>(null); // 收起没接数据的清单，回到原来看的那一样
  useEffect(() => { if (!isListing && !impact) before.current = name; }, [name, impact]);
  useTitle(impact ? '影响' : isListing ? '没接数据' : picked?.term.label ?? null);
  // 来回换的时候，看着的那一样两边都有就带过去。属性和活动类没有自己的影响，带的是它的类
  const shown = impact ? name ?? (isGraph ? firstIn(ontology) : null) : null;
  const other = impact ? (termOf(ontology, shown) ? shown : null) : [open?.term.name ?? null, litBy(open)].find((x) => x !== null && isInImpact(ontology, x)) ?? null;
  const detail = isListing ? <Unconnected ontology={ontology} /> : open ? <Details ontology={ontology} open={open} /> : <Missing ontology={ontology} name={name!} />;
  return (
    <main className={`mx-auto flex w-full max-w-[96rem] flex-1 flex-col pb-8 ${EDGES}`}>
      <div className="mb-3 flex items-center justify-between gap-1">
        <nav aria-label="看关系还是看影响" className="flex gap-1"><View href={termAt((impact ? other : name) ?? '')} on={!impact}>关系</View><View href={impact ? impactAt(name) : impactAt(other)} on={impact === true}>影响</View></nav>
        {!impact && unconnected.length > 0 && (
          <Button variant="line" size="lg" className="border-dashed border-foreground font-normal aria-pressed:border-solid" aria-pressed={isListing} nativeButton={false} render={<a href={isListing ? termAt(before.current ?? '') : termAt(UNCONNECTED)} />}>没接数据 {unconnected.length}</Button>
        )}
      </div>
      {impact ? <Impact ontology={ontology} name={name} isGraph={isGraph} /> : (
        <div className={`grid flex-1 items-start gap-6 ${editor ? 'xl:grid-cols-[minmax(0,1fr)_24rem]' : 'xl:grid-cols-[minmax(0,1fr)_17rem] min-[86rem]:grid-cols-[minmax(0,1fr)_18rem]'}`}>
          {(wide || name === null) && <><Graph ontology={ontology} lit={litBy(open)} className="top-22 max-lg:hidden xl:sticky" /><Shelf ontology={ontology} className="lg:hidden" /></>}
          {(wide || name !== null) && (
            <aside key={editor ? `${name}/edit` : open?.term.name ?? name} aria-label="选中的这一样" className="max-w-2xl min-w-0 max-xl:mx-auto max-xl:w-full">
              {!wide && !editor && <Back href="#/" />}
              <div className="animate-in duration-300 fade-in">{editor && picked ? <Editing target={name!} operator={editor} back={termAt(picked.term.name)} /> : detail}</div>
            </aside>
          )}
        </div>
      )}
    </main>
  );
}

const View = ({ href, on, children }: { href: string; on: boolean; children: ReactNode }) => (
  <Button variant="ghost" size="lg" aria-current={on ? 'true' : undefined} className={`px-4.5 text-[0.9375rem] ${on ? 'border-foreground' : 'text-muted-foreground'}`} nativeButton={false} render={<a href={href} />}>{children}</Button>
);

/** 窄屏不画图，照图上的三列一组一组地列。 */
function Shelf({ ontology, className }: { ontology: Ontology; className: string }) {
  const { uppers, records, trees, others, below } = sorted(ontology);
  const top = (names: string[]) => names.map((name) => ({ name, depth: 0 }));
  const groups = [
    { title: '客户', rows: [...top([...uppers, SUBJECT]), ...below(SUBJECT)] }, { title: '记录', rows: top(records) },
    ...trees.map((tree) => ({ title: of(ontology, tree).label, rows: [...top([tree]), ...below(tree)] })), { title: '别的', rows: top(others) },
  ].filter((g) => g.rows.length > 0);
  return (
    <div className={`grid items-start gap-x-6 gap-y-8 sm:grid-cols-2 ${className}`}>
      {groups.map(({ title, rows }) => (
        <section key={title}>
          <h2 className={`font-medium ${RULED}`}>{title}</h2>
          {rows.map(({ name, depth }) => {
            const c = of(ontology, name);
            return (
              <a key={name} href={termAt(name)} style={{ paddingLeft: 20 * depth }} className={`flex h-11 items-center justify-between gap-3 border-b text-[0.9375rem] ${depth === 0 ? 'font-medium' : ''} ${FOCUS}`}>
                {c.label}<span className="text-sm font-normal text-muted-foreground">{count(c.count)} {c.unit}</span>
              </a>
            );
          })}
        </section>
      ))}
    </div>
  );
}
const of = ({ classes }: Ontology, name: string): OntologyClass => classes.find((c) => c.name === name)!;
