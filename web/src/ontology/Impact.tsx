// 影响：一条线从数据表往右，传到类、函数、客群和策略，最后到活动。点一个，看它从哪里来，改它会动到哪里。走法和摆法见 impact.ts。
import { useMemo } from 'react';
import type { Ontology } from '../../../src/api.ts';
import { Button } from '#ui/button';
import { Head } from './Details.tsx';
import { Lines, useWidth } from './Graph.tsx';
import { boardOf, columnsOf, edgesOf, reach, ROW, wiresOf, type Item, type Kind } from './impact.ts';
import { Back, count, Counting, FOCUS, Missing, Part, RULED } from './parts.tsx';
import { editAt, impactAt, isSegment, SUBJECT } from './places.ts';

const itemsIn = (ontology: Ontology): Item[] => columnsOf(ontology).flatMap((c) => c.groups.flatMap((g) => g.items));
export const isInImpact = (ontology: Ontology, name: string): boolean => itemsIn(ontology).some((i) => i.name === name);
/** 没有点哪一样的时候，宽屏上先看第一个客群。 */
export const firstIn = ({ classes }: Ontology): string => (classes.find(isSegment) ?? classes.find((c) => c.name === SUBJECT))!.name;

export function Impact({ ontology, name, isGraph }: { ontology: Ontology; name: string | null; isGraph: boolean }) {
  const shown = name ?? (isGraph ? firstIn(ontology) : null);
  const item = itemsIn(ontology).find((i) => i.name === shown);
  if (!isGraph) return shown === null ? <List ontology={ontology} names={null} /> : (
    <div className="mx-auto w-full max-w-2xl">
      <Back href={impactAt(null)} />
      {item ? <><Picked ontology={ontology} item={item} /><Around ontology={ontology} name={item.name} /></> : <Missing ontology={ontology} name={shown} />}
    </div>
  );
  return (
    <div className="grid flex-1 items-start gap-x-10 gap-y-6 min-[86rem]:grid-cols-[minmax(0,1fr)_18rem]">
      <Board ontology={ontology} name={item ? shown : null} />
      <aside key={shown} aria-label="选中的这一样" className="sticky animate-in duration-300 fade-in max-[86rem]:bottom-0 max-[86rem]:-mb-8 max-[86rem]:bg-background max-[86rem]:pt-3 max-[86rem]:pb-6 min-[86rem]:top-22">
        {item ? <Picked ontology={ontology} item={item} /> : <Missing ontology={ontology} name={shown!} />}
      </aside>
    </div>
  );
}

function Board({ ontology, name }: { ontology: Ontology; name: string | null }) {
  const [box, width] = useWidth();
  const edges = useMemo(() => edgesOf(ontology), [ontology]);
  const board = useMemo(() => boardOf(columnsOf(ontology), width), [ontology, width]);
  const { wires, height } = useMemo(() => wiresOf(board, edges, name ?? ''), [board, edges, name]);
  const { up, down } = useMemo(() => reach(edges, name ?? ''), [edges, name]);
  return (
    <div ref={box} className="min-w-0 overflow-x-auto">
      {width > 0 && (
        <div className="relative" style={{ width: board.width, height }}>
          <Lines width={board.width} height={height} lines={wires.map((w) => ({ points: w.points, isDark: w.after }))} />
          {board.columns.map(({ title, x, width, titles }) => (
            <section key={title} aria-label={title}>
              <h2 className={`absolute top-0 truncate font-medium ${RULED}`} style={{ left: x, width }}>{title}</h2>
              {titles.map(({ text, y }) => <h3 key={text} className="absolute truncate pl-[11px] text-xs leading-4 text-muted-foreground" style={{ left: x, width, top: y - 19 }}>{text}</h3>)}
            </section>
          ))}
          {board.nodes.map((n) => {
            const look = n.name === name ? 'border-brand bg-brand text-brand-foreground' : down.has(n.name) ? 'border-foreground bg-card' : up.has(n.name) ? 'border-rule bg-card' : 'border-transparent text-muted-foreground hover:text-foreground';
            return (
              <a key={n.name} href={impactAt(n.name)} aria-current={n.name === name ? 'true' : undefined} style={{ left: n.x, top: n.y - ROW / 2, width: n.width, height: ROW }}
                className={`absolute flex items-center gap-1.5 rounded-full border px-2.5 text-sm transition-colors ${FOCUS} ${look} ${n.name === name || down.has(n.name) || up.has(n.name) ? 'font-medium' : ''}`}>
                <span className="min-w-0 flex-1 truncate">{n.label}</span>{n.count !== undefined && <span className="text-[0.8125rem] font-normal">{n.count === null ? <Counting /> : count(n.count)}</span>}
              </a>
            );
          })}
        </div>
      )}
    </div>
  );
}

const UNITS: [Kind, string][] = [['类', '个类'], ['函数', '个函数'], ['换算', '种换算'], ['客群', '个客群'], ['策略', '条策略'], ['活动', '个活动']];

/** 说明、写在哪个文件、去哪里改。数据表、策略和活动在页面上改不了。 */
function aboutOf(o: Ontology, { name, kind }: Item): { says: string | null; file: string | null; edit: string | null } {
  const by = <T extends { name: string }>(list: T[]): T => list.find((x) => x.name === name)!;
  switch (kind) {
    case '数据表': return { says: null, file: null, edit: null };
    case '类': { const c = by(o.classes); return { says: c.comment, file: c.definition?.file ?? null, edit: editAt(name) }; }
    case '函数': { const f = by(o.functions); return { says: f.comment, file: f.definition?.file ?? null, edit: f.definition && editAt(f.definition.file, name) }; }
    case '换算': { const p = by(o.properties); return { says: p.comment ?? p.source, file: p.definition?.file ?? null, edit: editAt(name) }; }
    case '客群': { const c = by(o.classes); return { says: c.conditions.join('，'), file: c.definition?.file ?? null, edit: c.definition && editAt(c.definition.file, name) }; }
    case '策略': { const p = by(o.policies); return { says: p.conditions.join('，'), file: p.definition?.file ?? null, edit: null }; }
    case '活动': { const c = by(o.campaigns); return { says: c.comment, file: c.definition?.file ?? null, edit: null }; }
  }
}

function Picked({ ontology, item }: { ontology: Ontology; item: Item }) {
  const { down } = reach(edgesOf(ontology), item.name);
  const { says, file, edit } = aboutOf(ontology, item);
  const hit = itemsIn(ontology).filter((i) => down.has(i.name));
  const words = UNITS.map(([kind, unit]) => [hit.filter((i) => i.kind === kind).length, unit] as const).filter(([n]) => n > 0).map(([n, unit]) => `${n} ${unit}`);
  const reached = hit.filter((i) => i.kind === '活动').map((i) => i.count ?? null);
  const people = reached.includes(null) ? null : reached.reduce<number>((sum, n) => sum + n!, 0);
  const unit = item.kind === '活动' ? '人能联系' : ontology.classes.find((c) => c.name === item.name)?.unit;
  return (
    <div className="grid gap-x-10 max-[86rem]:lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]">
      <div><Head kind={item.count === undefined ? item.kind : <>{item.kind}，{item.count === null ? <Counting /> : count(item.count)} {unit}</>} title={item.label} says={says} /></div>
      {item.kind !== '活动' && (
        <Part title="改它会动到">
          <p className="mt-1 font-heading text-[1.375rem] leading-8.5 text-balance">{words.length > 0 ? words.join('，') : '没有别的地方用到'}</p>
          {people !== 0 && <p className="mt-0.5 text-sm leading-5.5 text-muted-foreground">这些活动能联系的一共 {people === null ? <Counting /> : count(people)} 人次</p>}
        </Part>
      )}
      <div>
        <Part title="写在"><p className="mt-1 text-sm leading-5.5 wrap-anywhere">{file ?? '数据库'}</p></Part>
        {edit && <Button size="xl" className="mt-6" nativeButton={false} render={<a href={edit} />}>{item.kind === '客群' ? '改口径' : '修改'}</Button>}
      </div>
    </div>
  );
}

/** 窄屏不画图，来处和会动到的各列一份。 */
function Around({ ontology, name }: { ontology: Ontology; name: string }) {
  const { up, down } = reach(edgesOf(ontology), name);
  return (
    <>
      {up.size > 0 && <div className="mt-10"><h2 className="mb-4 font-heading text-xl">它从哪里来</h2><List ontology={ontology} names={up} /></div>}
      {down.size > 0 && <div className="mt-10"><h2 className="mb-4 font-heading text-xl">会动到的</h2><List ontology={ontology} names={down} /></div>}
    </>
  );
}

/** 照图上的五列，一组一组地列。names 是空的就全列。 */
function List({ ontology, names }: { ontology: Ontology; names: Set<string> | null }) {
  const columns = columnsOf(ontology).map(({ title, groups }) => ({ title, items: groups.flatMap((g) => g.items).filter((i) => names === null || names.has(i.name)) })).filter((c) => c.items.length > 0);
  return (
    <div className="grid items-start gap-x-6 gap-y-8 sm:grid-cols-2">
      {columns.map(({ title, items }) => (
        <section key={title}>
          <h3 className={`font-medium ${RULED}`}>{title}</h3>
          {items.map((i) => <a key={i.name} href={impactAt(i.name)} className={`flex h-11 items-center justify-between gap-3 border-b text-[0.9375rem] ${FOCUS}`}>{i.label}{i.count !== undefined && <span className="text-sm text-muted-foreground">{i.count === null ? <Counting /> : count(i.count)}</span>}</a>)}
        </section>
      ))}
    </div>
  );
}
