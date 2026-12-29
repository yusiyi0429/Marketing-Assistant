// 坐席页面，见实施计划第 12.4 节。先签入；没有来电时等候，接通后变成这一通的工作台。
import { useEffect, useState, type ReactNode } from 'react';
import { LogOut, Moon, Sun } from 'lucide-react';
import type { Health, Operator } from '../../src/api.ts';
import { Avatar, AvatarFallback } from '#ui/avatar';
import { Button } from '#ui/button';
import { useCall } from './call.ts';
import { Desk } from './Desk.tsx';
import { get, health } from './http.ts';
import { Idle } from './Idle.tsx';
import { Island, Unregistered } from './Phone.tsx';
import { SignIn } from './SignIn.tsx';

/** 签入的工号存在这里，刷新页面不用再选。 */
const SIGNED_IN = 'operator';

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
      <Header />
      {(operators ?? trouble) !== null && <SignIn operators={operators ?? []} trouble={trouble} onPick={signIn} />}
    </div>
  );
}

/** 签入以后。换一位签入就从头来，前一位接过的来电不留在画面上。 */
function Station({ operator, onSignOut }: { operator: Operator; onSignOut: () => void }) {
  const desk = useCall(operator);
  const { call } = desk;
  const [state, setState] = useState<Health | null | undefined>(undefined);
  // 打开页面和每次回到等来电时看一眼，发布可能换过
  useEffect(() => { if (call === null) void health().then(setState); }, [call === null]);
  useEffect(() => { document.title = call ? `${call.customerId} ${call.until === null ? '通话中' : '已完成'}` : '坐席工作台'; }, [call?.no, call?.until]);
  const run = call?.cards ?? state;
  const who = <><Avatar size="sm"><AvatarFallback className="bg-primary text-primary-foreground">{operator.name[0]}</AvatarFallback></Avatar><span className="max-lg:hidden">{operator.name}</span></>;
  return (
    <div className={`flex min-h-dvh flex-col ${call ? 'md:h-dvh' : ''}`}>
      <Header center={call && <Island call={call} desk={desk} />}>
        {run?.release && <p className="mr-1 text-xs text-muted-foreground max-xl:hidden">基准日 {run.as_of} · 发布 {run.release}</p>}
        {/* 通话中不能签出，先挂断 */}
        {call ? <span className="flex h-9 items-center gap-2 px-1.5 text-sm font-medium max-sm:hidden">{who}</span>
          : <Button variant="ghost" className="gap-2 pl-1.5" aria-label={`${operator.name}，签出`} title="签出" onClick={onSignOut}>{who}<LogOut data-icon="inline-end" /></Button>}
      </Header>
      {call?.until && call.unsaved.opt_out?.reason && <Unregistered what="谢绝营销" reason={call.unsaved.opt_out.reason} onRetry={() => void desk.retry('opt_out')} />}
      {call?.untouched && <Unregistered what="电话触达" reason={call.untouched} onRetry={() => void desk.retouch()} />}
      {call ? <Desk key={call.no} call={call} desk={desk} /> : <Idle state={state} desk={desk} />}
    </div>
  );
}

const Header = ({ center, children }: { center?: ReactNode; children?: ReactNode }) => (
  <header className="sticky top-0 z-20 mx-auto grid w-full max-w-[96rem] shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 bg-linear-to-b from-background from-70% px-4 py-3 md:px-6 md:py-4">
    <span className="flex size-10 items-center justify-center rounded-full bg-[#14161a]"><img src="/favicon.svg" alt="坐席工作台" className="size-6" /></span>
    <div className="col-start-2">{center}</div>
    <div className="flex items-center justify-end gap-2">{children}<ThemeButton /></div>
  </header>
);

function ThemeButton() {
  const [dark, setDark] = useState(() => localStorage.getItem('theme') === 'dark');
  const flip = () => {
    document.documentElement.classList.toggle('dark', !dark);
    localStorage.setItem('theme', dark ? 'light' : 'dark');
    setDark(!dark);
  };
  return <Button variant="ghost" size="icon" aria-label={dark ? '换成浅色' : '换成深色'} onClick={flip}>{dark ? <Sun /> : <Moon />}</Button>;
}
