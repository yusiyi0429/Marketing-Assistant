// 两个入口共用的页头：左边是现在这个入口，点开换到另一个，中间和右边由各自的页面放，最右边换深浅色。narrow 是窄屏上中间那块怎么放：alone 只留它，below 放到第二行。
import { useState, type ReactNode } from 'react';
import { ArrowUpRight, Check, ChevronsUpDown, Moon, Sun } from 'lucide-react';
import { Button } from '#ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '#ui/dropdown-menu';
import { SITES } from './places.ts';

export const Header = ({ name, center, narrow, children }: { name: string; center?: ReactNode; narrow?: 'alone' | 'below'; children?: ReactNode }) => (
  <header data-narrow={narrow} className="group/header sticky top-0 z-20 mx-auto grid w-full max-w-[96rem] shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 bg-linear-to-b from-background from-70% px-4 py-3 md:px-6 md:py-4">
    <Switcher name={name} />
    <div className="col-start-2 group-data-[narrow=alone]/header:max-sm:col-span-3 group-data-[narrow=alone]/header:max-sm:col-start-1 group-data-[narrow=below]/header:max-sm:col-span-3 group-data-[narrow=below]/header:max-sm:col-start-1 group-data-[narrow=below]/header:max-sm:row-start-2">{center}</div>
    <div className="col-start-3 row-start-1 flex items-center justify-end gap-2 group-data-[narrow=alone]/header:max-sm:hidden">{children}<ThemeButton /></div>
  </header>
);

/** 另一个入口在新标签页打开，正在谈的不受影响。 */
const Switcher = ({ name }: { name: string }) => (
  <DropdownMenu>
    <DropdownMenuTrigger render={<Button variant="ghost" size="lg" className="gap-2.5 justify-self-start pl-0 group-data-[narrow=alone]/header:max-sm:hidden" />} aria-label={`${name}，换到别的页面`}>
      <span className="flex size-10 items-center justify-center rounded-full bg-[#14161a]"><img src="/favicon.svg" alt="" className="size-6" /></span>
      <span className="max-lg:hidden">{name}</span>
      <ChevronsUpDown data-icon="inline-end" className="text-muted-foreground" />
    </DropdownMenuTrigger>
    <DropdownMenuContent className="w-auto min-w-52" sideOffset={8}>
      {SITES.map((site) => site.name === name
        ? <DropdownMenuItem key={site.path} aria-current="page">{site.name}<Check className="ml-auto" /></DropdownMenuItem>
        : <DropdownMenuItem key={site.path} render={<a href={site.path} target="_blank" />}>{site.name}<ArrowUpRight className="ml-auto text-muted-foreground" /></DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>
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
