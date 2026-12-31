// 本体平台，见实施计划第 12.5 节，四页：抽取，本体，函数和动作，发布。中间两页看的是正在运行的发布，看不用签入，改要签入。
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { LogOut } from 'lucide-react';
import type { Ontology, Operator } from '../../../src/api.ts';
import { Avatar, AvatarFallback } from '#ui/avatar';
import { Button } from '#ui/button';
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from '#ui/empty';
import { Tabs, TabsList, TabsTrigger } from '#ui/tabs';
import { Header } from '../Header.tsx';
import { fetching, get } from '../http.ts';
import { SignIn } from '../SignIn.tsx';
import { ExtractionPage } from './Extraction.tsx';
import { FunctionsPage } from './Functions.tsx';
import { OntologyPage } from './Ontology.tsx';
import { Pending } from './parts.tsx';
import { NAME, PAGES, placeOf, type Page } from './places.ts';
import { ReleasesPage } from './Releases.tsx';

/** 签入的工号存在这里，刷新页面不用再选。和客户经理的分开存，两边不是同一份名单。 */
const SIGNED_IN = 'steward';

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
  const last = useRef<Record<Page, string>>({ extraction: '#/extraction', ontology: '#/', functions: '#/functions', releases: '#/releases' });
  // 窄屏上整页滚动：打开一样就从头看，回到列表还在原处
  const offsets = useRef<Record<Page, number>>({ extraction: 0, ontology: 0, functions: 0, releases: 0 });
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

  const [operators, setOperators] = useState<Operator[] | null>(null);
  const [absent, setAbsent] = useState<string | null>(null);
  const [id, setId] = useState(() => localStorage.getItem(SIGNED_IN));
  useEffect(() => { void get<Operator[]>('/api/ontology/operators').then((o) => { setOperators(o); setAbsent(null); }, (e: Error) => setAbsent(e.message)); }, [visit]);
  const operator = operators?.find((o) => o.id === id) ?? null;
  const sign = (picked: string | null) => {
    if (picked === null) localStorage.removeItem(SIGNED_IN);
    else localStorage.setItem(SIGNED_IN, picked);
    setId(picked);
  };

  function page() {
    const needsName = place.page === 'extraction' || place.page === 'releases' || place.editing;
    if (needsName && operator === null) return (operators ?? absent) !== null && <SignIn operators={operators ?? []} none="没有这个人" trouble={absent} onPick={sign} />;
    if (operator && (place.page === 'extraction' || place.page === 'releases')) {
      // 启用、写进文件以后，别的页看的也是新的。换一位签入就从头来
      return place.page === 'extraction' ? <ExtractionPage key={operator.id} operator={operator} name={place.name} /> : <ReleasesPage key={operator.id} operator={operator} name={place.name} onActivated={load} />;
    }
    if (ontology) return place.page === 'functions' ? <FunctionsPage ontology={ontology} place={place} trial={{ customer, onCustomer: setCustomer }} editor={place.editing ? operator : null} /> : <OntologyPage ontology={ontology} name={place.name} editor={place.editing ? operator : null} />;
    if (trouble === null) return <Pending className="mx-auto w-full max-w-[96rem] flex-1 px-4 pb-4 md:px-6 md:pb-6" />;
    return <Empty><EmptyHeader><EmptyTitle>{trouble}</EmptyTitle></EmptyHeader><EmptyContent><Button onClick={load}>重试</Button></EmptyContent></Empty>;
  }

  return (
    <div className="flex min-h-dvh flex-col lg:h-dvh">
      <Header name={NAME} narrow="below" center={
        <Tabs value={place.page} onValueChange={(to: Page) => { location.hash = last.current[to]; }}>
          <TabsList className="group-data-horizontal/tabs:h-10">{Object.entries(PAGES).map(([key, label]) => <TabsTrigger key={key} value={key} className="px-3 sm:px-5">{label}</TabsTrigger>)}</TabsList>
        </Tabs>
      }>
        {ontology && <p className="mr-1 text-xs text-muted-foreground max-md:hidden">基准日 {ontology.as_of} · 发布 {ontology.release}</p>}
        {operator && (
          <Button variant="ghost" className="gap-2 pl-1.5" aria-label={`${operator.name}，签出`} title="签出" onClick={() => sign(null)}>
            <Avatar size="sm"><AvatarFallback className="bg-primary text-primary-foreground">{operator.name[0]}</AvatarFallback></Avatar><span className="max-lg:hidden">{operator.name}</span><LogOut data-icon="inline-end" />
          </Button>
        )}
      </Header>
      {page()}
    </div>
  );
}
