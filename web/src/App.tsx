// 客户经理的页面，见实施计划第 12.4 节。先签入；没有在谈时看首页或一个活动的名单，开始谈以后变成这一位客户的工作台。
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { LogOut } from 'lucide-react';
import type { Health, Operator } from '../../src/api.ts';
import { Avatar, AvatarFallback } from '#ui/avatar';
import { Button } from '#ui/button';
import { useCall } from './call.ts';
import { Desk } from './Desk.tsx';
import { Header } from './Header.tsx';
import { Home } from './Home.tsx';
import { get, health } from './http.ts';
import { Inquiry } from './Inquiry.tsx';
import { List } from './List.tsx';
import { Dial, Island, Unregistered } from './Phone.tsx';
import { campaignAt, SITES } from './places.ts';
import { SignIn } from './SignIn.tsx';

const NAME = SITES[0].name;
/** 签入的工号存在这里，刷新页面不用再选。 */
const SIGNED_IN = 'operator';

const onHash = (listener: () => void) => {
  addEventListener('hashchange', listener);
  return () => removeEventListener('hashchange', listener);
};

export function App() {
  const [operators, setOperators] = useState<Operator[] | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [id, setId] = useState(() => localStorage.getItem(SIGNED_IN));
  useEffect(() => { void get<Operator[]>('/api/operators').then(setOperators, (e: Error) => setTrouble(e.message)); }, []);
  const operator = operators?.find((o) => o.id === id);
  const signIn = (picked: string) => {
    localStorage.setItem(SIGNED_IN, picked);
    setId(picked);
  };
  const signOut = () => {
    localStorage.removeItem(SIGNED_IN);
    setId(null);
  };
  if (operator) return <Station operator={operator} onSignOut={signOut} />;
  return (
    <div className="flex min-h-dvh flex-col">
      <Header name={NAME} />
      {(operators ?? trouble) !== null && <SignIn operators={operators ?? []} trouble={trouble} onPick={signIn} />}
    </div>
  );
}

/** 签入以后。换一位签入就从头来，前一位谈过的不留在画面上。 */
function Station({ operator, onSignOut }: { operator: Operator; onSignOut: () => void }) {
  const desk = useCall(operator);
  const { call, open, atRisk } = desk;
  const campaign = campaignAt(useSyncExternalStore(onHash, () => location.hash));
  const queues = useRef(new Map<string, string[]>());
  const [state, setState] = useState<Health | null | undefined>(undefined);
  // 打开页面和每次谈完时看一眼，发布可能换过
  useEffect(() => { if (call === null) void health().then(setState); }, [call === null]);
  const live = call?.until === null;
  useEffect(() => { document.title = call ? `${call.customerId} ${live ? '谈话中' : '已结束'}` : NAME; }, [call?.no, live]);
  // 接通没有要到结束才登记，所以谈到一半不让后退带走。看的是谈过的，后退就是回到来的地方
  useEffect(() => {
    if (call === null) return;
    const here = location.hash;
    const back = () => { if (!live) open(null); else if (location.hash !== here) location.hash = here; };
    addEventListener('hashchange', back);
    return () => removeEventListener('hashchange', back);
  }, [call?.no, live]);
  // 刷新、关掉、换到另一个入口，会丢东西的先问一声
  useEffect(() => {
    if (!atRisk) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', ask);
    return () => removeEventListener('beforeunload', ask);
  }, [atRisk]);
  const run = call?.cards ?? state;
  const who = <><Avatar size="sm"><AvatarFallback className="bg-primary text-primary-foreground">{operator.name[0]}</AvatarFallback></Avatar><span className="max-lg:hidden">{operator.name}</span></>;
  return (
    <div className={`flex min-h-dvh flex-col ${call ?? campaign ? 'md:h-dvh' : ''}`}>
      <Header name={NAME} center={call ? <Island call={call} desk={desk} /> : <Dial desk={desk} />} narrow={call ? 'alone' : 'below'}>
        {run?.release && <p className="mr-1 text-xs text-muted-foreground max-xl:hidden">基准日 {run.as_of} · 发布 {run.release}</p>}
        {/* 谈话中不能签出，先结束 */}
        {call ? <span className="flex h-9 items-center gap-2 px-1.5 text-sm font-medium">{who}</span>
          : <Button variant="ghost" className="gap-2 pl-1.5" aria-label={`${operator.name}，签出`} title="签出" onClick={onSignOut}>{who}<LogOut data-icon="inline-end" /></Button>}
      </Header>
      {call && !live && <Unregistered call={call} onRetry={(key) => void desk.retry(key)} />}
      {call ? call.search ? <Inquiry key={call.no} call={call} search={call.search} desk={desk} /> : <Desk key={call.no} call={call} desk={desk} />
        : campaign ? <List key={campaign} operator={operator} campaign={campaign} queues={queues} desk={desk} />
          : <Home operator={operator} state={state} desk={desk} />}
    </div>
  );
}
