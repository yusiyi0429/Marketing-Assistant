// 两个入口共用的页头：左边标志，中间和右边由各自的页面放，最右边换深浅色。
import { useState, type ReactNode } from 'react';
import { Moon, Sun } from 'lucide-react';
import { Button } from '#ui/button';

export const Header = ({ name, center, children }: { name: string; center?: ReactNode; children?: ReactNode }) => (
  <header className="sticky top-0 z-20 mx-auto grid w-full max-w-[96rem] shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 bg-linear-to-b from-background from-70% px-4 py-3 md:px-6 md:py-4">
    <span className="flex size-10 items-center justify-center rounded-full bg-[#14161a]"><img src="/favicon.svg" alt={name} className="size-6" /></span>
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
