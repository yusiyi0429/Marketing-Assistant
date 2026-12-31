// 本体页：左边是图，右边是打开的那一样。窄的时候先看图，再窄就先看列表，打开了换成详情。
import { useSyncExternalStore } from 'react';
import { ArrowLeft } from 'lucide-react';
import type { Ontology, OntologyClass, Operator } from '../../../src/api.ts';
import { Button } from '#ui/button';
import { Card } from '#ui/card';
import { Details, termOf, type Term } from './Details.tsx';
import { Editing } from './Editing.tsx';
import { Graph, type Lit } from './Graph.tsx';
import { count, FOCUS, Missing, useTitle } from './parts.tsx';
import { SUBJECT, termAt } from './places.ts';
import { Search } from './Search.tsx';

/** 放得下图和详情两栏。 */
const TWO = matchMedia('(min-width: 80rem)');
const onTwo = (listener: () => void) => {
  TWO.addEventListener('change', listener);
  return () => TWO.removeEventListener('change', listener);
};

/** 属性点亮它的类，活动点亮它归的那一类。 */
function litBy(open: Term | null): Lit {
  switch (open?.kind) {
    case undefined: return { cls: null, relation: null };
    case 'class': return { cls: open.term.name, relation: null };
    case 'property': return { cls: open.term.of, relation: null };
    case 'relation': return { cls: null, relation: open.term.name };
    case 'policy': return { cls: 'Policy', relation: null };
    case 'campaign': return { cls: open.term.class, relation: null };
  }
}

/** editor 是签入的人，正在改打开的这一样；只是看的是空的。 */
export function OntologyPage({ ontology, name, editor }: { ontology: Ontology; name: string | null; editor: Operator | null }) {
  const two = useSyncExternalStore(onTwo, () => TWO.matches);
  const valued = ontology.properties.find((p) => p.values.some((v) => v.name === name)); // 取值没有自己的一页，看的是它的属性
  const picked = termOf(ontology, valued?.name ?? name);
  const open = picked ?? (two && name === null ? termOf(ontology, SUBJECT) : null); // 宽屏右边不空着，先放客户
  useTitle(picked?.term.label ?? null);
  return (
    <main className="mx-auto grid w-full max-w-[96rem] flex-1 gap-6 px-4 pb-4 md:px-6 md:pb-6 lg:min-h-0 xl:grid-cols-[minmax(0,1fr)_22rem] min-[1400px]:grid-cols-[minmax(0,1fr)_24rem]">
      {(two || name === null) && (
        <section className="relative flex min-h-0 min-w-0 flex-col">
          <Search ontology={ontology} className="z-10 w-full lg:absolute lg:top-0 lg:left-0 lg:w-80" />
          <Graph ontology={ontology} lit={litBy(open)} className="min-h-0 flex-1 max-lg:hidden" />
          <Shelf ontology={ontology} className="lg:hidden" />
        </section>
      )}
      {(two || name !== null) && (
        <Card key={editor ? `${name}/edit` : open?.term.name ?? name} className="mx-auto block min-h-0 w-full max-w-3xl overflow-y-auto px-6 py-6 shadow-xl shadow-shade/5 md:px-7 md:py-7">
          {!two && !editor && <Button variant="ghost" size="sm" className="mb-3 -ml-2" nativeButton={false} render={<a href="#/" />}><ArrowLeft data-icon="inline-start" />全部</Button>}
          <div className="animate-in duration-300 fade-in slide-in-from-bottom-1">{editor && picked ? <Editing target={name!} operator={editor} back={termAt(picked.term.name)} /> : open ? <Details ontology={ontology} open={open} /> : <Missing ontology={ontology} name={name!} />}</div>
        </Card>
      )}
    </main>
  );
}

/** 窄屏不画图，类一组一组地列。 */
function Shelf({ ontology: { classes }, className }: { ontology: Ontology; className: string }) {
  const below = (c: OntologyClass, depth = 1): { c: OntologyClass; depth: number }[] => classes.filter((x) => x.parent === c.name).flatMap((x) => [{ c: x, depth }, ...below(x, depth + 1)]);
  const roots = classes.filter((c) => c.parent === null).map((c) => [{ c, depth: 0 }, ...below(c)]);
  const [grown, single] = [roots.filter((rows) => rows.length > 1), roots.filter((rows) => rows.length === 1).flat()];
  return (
    <div className={`mt-4 grid items-start gap-4 sm:grid-cols-2 ${className}`}>
      {[grown[0]!, single, ...grown.slice(1)].map((rows) => (
        <Card key={rows[0]!.c.name} className="gap-0 px-2 py-2 shadow-sm">
          {rows.map(({ c, depth }) => (
            <a key={c.name} href={termAt(c.name)} style={{ paddingLeft: 16 + Math.max(0, depth - 1) * 22 }}
              className={`flex h-11 items-center justify-between rounded-full pr-4 text-sm transition-colors hover:bg-muted/60 ${FOCUS} ${depth === 0 && rows !== single ? 'font-heading text-base font-semibold' : 'font-medium'}`}>
              {c.label}<span className="font-sans text-xs font-normal text-muted-foreground">{count(c.count)} {c.unit}</span>
            </a>
          ))}
        </Card>
      ))}
    </div>
  );
}
