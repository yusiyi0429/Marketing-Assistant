// 客户经理的页面，见实施计划第 12.4 节。先签入；没有在谈时看首页或一个活动的名单，开始谈以后变成这一位客户的工作台。
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Health, Operator } from '../../src/api.ts';
import { phaseOf, useCall } from './call.ts';
import { Desk } from './Desk.tsx';
import { Dial } from './Dial.tsx';
import { Header } from './Header.tsx';
import { Home } from './Home.tsx';
import { get, health } from './http.ts';
import { Inquiry } from './Inquiry.tsx';
import { List } from './List.tsx';
import { Island, Unregistered } from './Phone.tsx';
import { campaignAt, SITES } from './places.ts';
import { SignIn } from './SignIn.tsx';

const NAME = SITES[0].name;
/** 页头和下面的内容两边对齐。 */
const EDGES = 'min-h-22 px-[clamp(1.25rem,3.4vw,3rem)] md:px-[clamp(1.25rem,3.4vw,3rem)]';
/** 标题栏里怎么写。 */
const PHASES = { ready: '准备', talking: '谈话中', ended: '已结束' } as const;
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
      <Header name={NAME} className={EDGES} />
      {(operators ?? trouble) !== null && <SignIn operators={operators ?? []} trouble={trouble} onPick={signIn} />}
    </div>
  );
}

/** 签入以后。换一位签入就从头来，前一位谈过的不留在画面上。 */
function Station({ operator, onSignOut }: { operator: Operator; onSignOut: () => void }) {
  const desk = useCall(operator);
  const { call, open, quit, atRisk } = desk;
  const campaign = campaignAt(useSyncExternalStore(onHash, () => location.hash));
  const queues = useRef(new Map<string, string[]>());
  const [state, setState] = useState<Health | null | undefined>(undefined);
  // 打开页面和每次谈完时看一眼，发布可能换过
  useEffect(() => { if (call === null) void health().then(setState); }, [call === null]);
  const phase = call && phaseOf(call);
  useEffect(() => { document.title = call && phase ? `${call.customerId} ${PHASES[phase]}` : NAME; }, [call?.no, phase]);
  // 接通没有要到结束才登记，所以谈到一半不让后退带走。还没有打的，后退就是不打了；看的是谈过的，后退就是回到来的地方
  useEffect(() => {
    if (phase === null) return;
    const here = location.hash;
    const back = () => {
      if (phase === 'ended') open(null);
      else if (phase === 'ready') quit();
      else if (location.hash !== here) location.hash = here;
    };
    addEventListener('hashchange', back);
    return () => removeEventListener('hashchange', back);
  }, [call?.no, phase]);
  // 刷新、关掉、换到另一个入口，会丢东西的先问一声
  useEffect(() => {
    if (!atRisk) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', ask);
    return () => removeEventListener('beforeunload', ask);
  }, [atRisk]);
  const run = call?.cards ?? state;
  return (
    <div className={`flex min-h-dvh flex-col ${!call && campaign ? 'md:h-dvh' : ''}`}>
      <Header name={NAME} className={EDGES} center={call ? <Island call={call} desk={desk} /> : <Dial desk={desk} />} narrow={call ? 'alone' : 'below'}
        person={{ name: operator.name, note: run?.release ? `基准日 ${run.as_of} · 发布 ${run.release}` : null, onSignOut: call ? null : onSignOut }} />
      {call && phase === 'ended' && <Unregistered call={call} onRetry={(key) => void desk.retry(key)} />}
      {call ? call.search ? <Inquiry key={call.no} call={call} search={call.search} desk={desk} /> : <Desk key={call.no} call={call} desk={desk} />
        : campaign ? <List key={campaign} operator={operator} campaign={campaign} queues={queues} desk={desk} />
          : <Home operator={operator} state={state} desk={desk} />}
    </div>
  );
}
