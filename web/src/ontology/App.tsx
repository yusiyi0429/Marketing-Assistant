// 本体平台，见实施计划第 12.5 节：本体一页，函数和动作一页。看的是正在运行的发布，只看不改。
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Ontology } from '../../../src/api.ts';
import { Button } from '#ui/button';
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from '#ui/empty';
import { Tabs, TabsList, TabsTrigger } from '#ui/tabs';
import { Header } from '../Header.tsx';
import { fetching, get } from '../http.ts';
import { FunctionsPage } from './Functions.tsx';
import { OntologyPage } from './Ontology.tsx';
import { Pending } from './parts.tsx';
import { NAME, placeOf, type Place } from './places.ts';

history.scrollRestoration = 'manual'; // 后退时滚到哪里由下面管，浏览器滚的时候列表还没有画出来
const onHash = (listener: () => void) => {
  addEventListener('hashchange', listener);
  return () => removeEventListener('hashchange', listener);
};

export function App() {
  const hash = useSyncExternalStore(onHash, () => location.hash);
  const place = useMemo(() => placeOf(hash), [hash]);
  const [ontology, setOntology] = useState<Ontology | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [visit, setVisit] = useState(0);
  const load = () => setVisit((n) => n + 1);
  useEffect(() => fetching(() => get<Ontology>('/api/ontology'), (o) => { setOntology(o); setTrouble(null); }, setTrouble), [visit]);
  // 回到这个标签页时再取一次，发布可能换过。取不到就还看原来的
  useEffect(() => {
    const back = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, []);

  // 两页各记着上次看到哪里，换回来还在原处
  const last = useRef<Record<Place['page'], string>>({ ontology: '#/', functions: '#/functions' });
  // 窄屏上整页滚动：打开一样就从头看，回到列表还在原处
  const offsets = useRef<Record<Place['page'], number>>({ ontology: 0, functions: 0 });
  useEffect(() => {
    const keep = () => {
      const { page, name } = placeOf(location.hash);
      if (name === null) offsets.current[page] = scrollY;
    };
    addEventListener('scroll', keep, { passive: true });
    return () => removeEventListener('scroll', keep);
  }, []);
  useLayoutEffect(() => {
    last.current[place.page] = hash;
    scrollTo(0, place.name === null ? offsets.current[place.page] : 0);
  }, [hash]);
  const [customer, setCustomer] = useState(''); // 试的那一位，两页来回看都还在

  return (
    <div className="flex min-h-dvh flex-col lg:h-dvh">
      <Header name={NAME} center={
        <Tabs value={place.page} onValueChange={(page: Place['page']) => { location.hash = last.current[page]; }}>
          <TabsList className="group-data-horizontal/tabs:h-10"><TabsTrigger value="ontology" className="px-5">本体</TabsTrigger><TabsTrigger value="functions" className="px-5">函数和动作</TabsTrigger></TabsList>
        </Tabs>
      }>
        {ontology && <p className="mr-1 text-xs text-muted-foreground max-md:hidden">基准日 {ontology.as_of} · 发布 {ontology.release}</p>}
      </Header>
      {ontology ? (place.page === 'ontology' ? <OntologyPage ontology={ontology} name={place.name} /> : <FunctionsPage ontology={ontology} place={place} trial={{ customer, onCustomer: setCustomer }} />)
        : trouble === null ? <Pending className="mx-auto w-full max-w-[96rem] flex-1 px-4 pb-4 md:px-6 md:pb-6" />
        : <Empty><EmptyHeader><EmptyTitle>{trouble}</EmptyTitle></EmptyHeader><EmptyContent><Button onClick={load}>重试</Button></EmptyContent></Empty>}
    </div>
  );
}
