// 本体平台，见实施计划第 12.5 节，四页：抽取，本体，函数和动作，发布。中间两页看的是正在运行的发布，看不用签入，改要签入。
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Contactable, Ontology, Operator, Todo } from '../../../src/api.ts';
import { Button } from '#ui/button';
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from '#ui/empty';
import { Tabs, TabsList, TabsTrigger } from '#ui/tabs';
import { EDGES, Header } from '../Header.tsx';
import { fetching, get } from '../http.ts';
import { SignIn } from '../SignIn.tsx';
import { ExtractionPage } from './Extraction.tsx';
import { FunctionsPage } from './Functions.tsx';
import { isStill, OntologyPage } from './Ontology.tsx';
import { Pending } from './parts.tsx';
import { NAME, PAGES, placeOf, type Page } from './places.ts';
import { ReleasesPage } from './Releases.tsx';
import { Search } from './Search.tsx';
import { ThresholdPage } from './Threshold.tsx';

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

  // 活动能联系几位要算几秒，图先画出来，算好了再填上。别的页用不到，不去算
  const isShown = place.page === 'ontology';
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!isShown || !ontology?.campaigns.some((c) => c.contactable === null)) return;
    let over = false;
    let again: ReturnType<typeof setTimeout> | undefined;
    void get<Contactable>('/api/ontology/contactable').then(({ release, as_of, counts }) => {
      if (over) return;
      if (release !== ontology.release || as_of !== ontology.as_of) load(); // 中间换过发布，定义也要重新取
      else setOntology({ ...ontology, campaigns: ontology.campaigns.map((c) => ({ ...c, contactable: counts[c.name]! })) });
    }, () => { if (!over) again = setTimeout(() => setAttempt((n) => n + 1), 5_000); });
    return () => { over = true; clearTimeout(again); };
  }, [ontology, isShown, attempt]);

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
  const shown = useRef('');
  useLayoutEffect(() => {
    last.current[place.page] = hash;
    const screen = isStill(place) ? 'impact' : hash;
    if (screen !== shown.current) scrollTo(0, place.name === null ? offsets.current[place.page] : 0);
    shown.current = screen;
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

  const [todo, setTodo] = useState<Todo | null>(null);
  const [changes, setChanges] = useState(0); // 处置、写文件、复核过几次，做完一次数就重新取
  const onChanged = () => setChanges((n) => n + 1);
  useEffect(() => {
    let over = false;
    const got = (now: Todo | null) => { if (!over) setTodo(now); };
    void get<Todo>('/api/ontology/todo').then(got, () => got(null)); // 取不到就不写数
    return () => { over = true; };
  }, [place.page, visit, changes]);

  /** 正在改的客群，只要挪一个数就能改的。 */
  const gated = place.page === 'functions' && place.group === 'segments' && place.editing ? ontology?.classes.find((c) => c.name === place.name && c.gate && c.definition) : undefined;
  function page() {
    const needsName = place.page === 'extraction' || place.page === 'releases' || place.editing;
    if (needsName && operator === null) return (operators ?? absent) !== null && <SignIn operators={operators ?? []} none="没有这个人" trouble={absent} onPick={sign} />;
    // 启用、写进文件以后，别的页看的也是新的。换一位签入就从头来
    if (operator && place.page === 'extraction') return <ExtractionPage key={operator.id} operator={operator} name={place.name} onChanged={onChanged} />;
    if (operator && place.page === 'releases') return <ReleasesPage key={operator.id} operator={operator} name={place.name} onChanged={onChanged} onActivated={load} />;
    if (ontology && operator && gated) return <ThresholdPage key={gated.name} segment={gated} operator={operator} />;
    if (ontology && place.page === 'functions') return <FunctionsPage ontology={ontology} place={place} trial={{ customer, onCustomer: setCustomer }} editor={place.editing ? operator : null} />;
    if (ontology && place.page === 'ontology') return <OntologyPage ontology={ontology} place={place} editor={place.editing ? operator : null} />;
    if (trouble === null) return <Pending className={`mx-auto w-full max-w-[96rem] flex-1 pb-8 ${EDGES}`} />;
    return <Empty><EmptyHeader><EmptyTitle>{trouble}</EmptyTitle></EmptyHeader><EmptyContent><Button onClick={load}>重试</Button></EmptyContent></Empty>;
  }

  const isSplit = place.page === 'extraction' || (place.page === 'functions' && !gated); // 左右两栏各自滚动的，宽屏上正好一屏
  return (
    <div className={`flex min-h-dvh flex-col ${isSplit ? 'lg:h-dvh' : ''}`}>
      <Header name={NAME} narrow="below" person={{ name: operator?.name ?? null, note: ontology && `基准日 ${ontology.as_of} · 发布 ${ontology.release}`, onSignOut: () => sign(null) }} center={
        <Tabs value={place.page} onValueChange={(to: Page) => { location.hash = last.current[to]; }} className="items-center">
          <TabsList variant="solid">
            {(Object.entries(PAGES) as [Page, string][]).map(([key, label]) => (
              <TabsTrigger key={key} value={key} className="px-2.75 text-[0.9375rem] md:px-4.5">{label}{(key === 'extraction' || key === 'releases') && todo !== null && todo[key] > 0 && <span className="text-[0.8125rem] font-normal opacity-72">{todo[key]}</span>}</TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      }>
        {ontology && <Search ontology={ontology} />}
      </Header>
      {page()}
    </div>
  );
}
