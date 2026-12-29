// 坐席页面，见实施计划第 12.4 节。没有来电时等候，接通后变成这一通的工作台。
import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import type { Health } from '../../src/api.ts';
import { Button } from '#ui/button';
import { useCall } from './call.ts';
import { Desk } from './Desk.tsx';
import { health } from './http.ts';
import { Idle } from './Idle.tsx';
import { Island } from './Phone.tsx';

export function App() {
  const desk = useCall();
  const { call } = desk;
  const [state, setState] = useState<Health | null | undefined>(undefined);
  // 打开页面和每次回到等来电时看一眼，发布可能换过
  useEffect(() => { if (call === null) void health().then(setState); }, [call === null]);
  useEffect(() => { document.title = call ? `${call.customerId} ${call.until === null ? '通话中' : '已完成'}` : '坐席工作台'; }, [call?.no, call?.until]);
  const run = call?.cards ?? state;
  return (
    <div className={`flex min-h-dvh flex-col ${call ? 'md:h-dvh' : ''}`}>
      <header className="sticky top-0 z-20 mx-auto grid w-full max-w-[96rem] shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 bg-linear-to-b from-background from-70% px-4 py-3 md:px-6 md:py-4">
        <span className="flex size-10 items-center justify-center rounded-full bg-[#14161a]"><img src="/favicon.svg" alt="坐席工作台" className="size-6" /></span>
        <div className="col-start-2">{call && <Island call={call} desk={desk} />}</div>
        <div className="flex items-center justify-end gap-2">
          {run?.release && <p className="text-xs text-muted-foreground max-md:hidden">基准日 {run.as_of} · 发布 {run.release}</p>}
          <ThemeButton />
        </div>
      </header>
      {call ? <Desk key={call.no} call={call} desk={desk} /> : <Idle state={state} desk={desk} />}
    </div>
  );
}

function ThemeButton() {
  const [dark, setDark] = useState(() => localStorage.getItem('theme') === 'dark');
  const flip = () => {
    document.documentElement.classList.toggle('dark', !dark);
    localStorage.setItem('theme', dark ? 'light' : 'dark');
    setDark(!dark);
  };
  return <Button variant="ghost" size="icon" aria-label={dark ? '换成浅色' : '换成深色'} onClick={flip}>{dark ? <Sun /> : <Moon />}</Button>;
}
