// 两个入口共用的页头：左边是现在这个入口，点开换到另一个，中间和右边由各自的页面放。narrow 是窄屏上中间那块怎么放：alone 只留它，below 放到第二行。
import { useState, type ReactNode } from 'react';
import { Check, LogOut, Moon, Sun, UserRound } from 'lucide-react';
import { Button } from '#ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '#ui/dropdown-menu';
import { SITES } from './places.ts';

/** 签入的这一位，还没有签入的 name 是空的。note 是基准日和发布号；正在谈的不能签出，onSignOut 是空的。 */
export type Person = { name: string | null; note: string | null; onSignOut: (() => void) | null };

/** 页头和下面的内容两边对齐。 */
export const EDGES = 'px-[clamp(1.25rem,3.4vw,3rem)]';

/** 右边是 children 和姓名，别的都在姓名点开的菜单里。没有 person 的只能换深浅色。 */
export const Header = ({ name, center, narrow, person, children }: { name: string; center?: ReactNode; narrow?: 'alone' | 'below'; person?: Person; children?: ReactNode }) => (
  <header data-narrow={narrow} className={`group/header sticky top-0 z-20 mx-auto grid min-h-22 w-full max-w-[96rem] shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 bg-linear-to-b from-background from-70% py-3 md:py-4 ${EDGES}`}>
    <Switcher name={name} />
    <div className="col-start-2 group-data-[narrow=alone]/header:max-sm:col-span-3 group-data-[narrow=alone]/header:max-sm:col-start-1 group-data-[narrow=below]/header:max-sm:col-span-3 group-data-[narrow=below]/header:max-sm:col-start-1 group-data-[narrow=below]/header:max-sm:row-start-2">{center}</div>
    <div className="col-start-3 row-start-1 flex items-center justify-end gap-1 group-data-[narrow=alone]/header:max-sm:hidden">{children}{person ? <PersonMenu person={person} /> : <ThemeButton />}</div>
  </header>
);

/** 在当前标签页换过去。正在谈的、没有登记成的，App.tsx 会让浏览器先问一声。 */
const Switcher = ({ name }: { name: string }) => (
  <DropdownMenu>
    <DropdownMenuTrigger render={<Button variant="ghost" size="pill" className="-ml-3 gap-3 justify-self-start border-0 px-3 group-data-[narrow=alone]/header:max-sm:hidden" />} aria-label={`${name}，换到别的页面`}>
      <svg viewBox="0 0 64 64" aria-hidden="true" className="size-7.5"><path fill="currentColor" d="M56.09 42.21c-1.02-1.82-2.09-3.61-3.27-5.33c-1.24-1.81-2.59-3.55-4.04-5.19c-3.54-3.98-7.78-7.34-12.51-9.8c-1.57-.82-3.2-1.56-4.88-2.11c-.6-.2-1.2-.38-1.81-.51c-.42-.1-1.47-.32-1.86-.26c-.2 .03-.41 .09-.58 .21c-.27 .18-.46 .42-.56 .73c-.09 .26-.06 .34-.05 .61c.01 .26 .34 .91 .46 1.17c.11 .26 .3 .57 .45 .82c.86 1.42 1.97 2.71 3.1 3.93c.84 .92 1.73 1.81 2.62 2.69c1.92 1.92 3.89 3.8 5.64 5.87c1.01 1.19 1.97 2.45 2.75 3.81c1.01 1.77 1.84 3.85 1.74 5.93c-.03 .63-.13 1.25-.34 1.84c-.38 1.11-1.06 2.05-2 2.74c-3.29 2.42-8.58 .89-12.06-.38c-2.54-.94-5.01-2.09-7.41-3.36c-5.6-2.97-10.94-6.66-15.39-11.2c-1.61-1.64-3.11-3.39-4.47-5.23c-.56-.76-1.1-1.53-1.62-2.31l0 -10.19l.16 .01c2.27-3.03 4.89-5.8 7.85-8.16c2.23-1.78 4.65-3.33 7.21-4.58c3.66-1.8 7.59-2.98 11.63-3.6c.63-.1 1.27-.18 1.9-.26c.33-.03 .71-.08 1.04-.1c.18-.01 .35 0 .53 0c.4 0 .81 0 1.22 0c1.16 0 2.33 0 3.49 0c1.22 0 2.45 0 3.67 0c.35 0 .7 0 1.05 0c.29 0 .58 0 .87 .01c.23 .01 .46 .04 .69 .06c.35 .03 .7 .06 1.05 .1c1.56 .16 3.12 .35 4.68 .58c5.7 .84 11.33 2.08 16.96 3.3l0 7.5c-4.57-1.21-9.12-2.52-13.73-3.62c-8.33-2-17.83-3.59-26.13-.69c-2.83 .99-5.46 2.51-7.77 4.42c-3.41 2.83-6.1 6.41-8.46 10.13c1.02 1.82 2.09 3.61 3.27 5.33c1.24 1.81 2.59 3.55 4.04 5.19c3.54 3.98 7.78 7.34 12.51 9.8c1.57 .82 3.2 1.56 4.88 2.11c.6 .2 1.2 .38 1.81 .51c.42 .1 1.47 .32 1.86 .26c.2-.03 .41-.09 .58-.21c.27-.18 .46-.42 .56-.73c.09-.26 .06-.34 .05-.61c-.01-.26-.34-.91-.46-1.17c-.11-.26-.3-.57-.45-.82c-.86-1.42-1.97-2.71-3.1-3.93c-.84-.92-1.73-1.81-2.62-2.69c-1.92-1.92-3.89-3.8-5.64-5.87c-1.01-1.19-1.97-2.45-2.75-3.81c-1.01-1.77-1.84-3.85-1.74-5.93c.03-.63 .13-1.25 .34-1.84c.38-1.11 1.06-2.05 2-2.74c3.29-2.42 8.58-.89 12.06 .38c2.54 .94 5.01 2.09 7.41 3.36c5.6 2.97 10.94 6.66 15.39 11.2c1.61 1.64 3.11 3.39 4.47 5.23c.56 .76 1.1 1.53 1.62 2.31l0 10.19l-.16 -.01c-2.27 3.03-4.89 5.8-7.85 8.16c-2.23 1.78-4.65 3.33-7.21 4.58c-3.66 1.8-7.59 2.98-11.63 3.6c-.63 .1-1.27 .18-1.9 .26c-.33 .03-.71 .08-1.04 .1c-.18 .01-.35 0-.53 0c-.4 0-.81 0-1.22 0c-1.16 0-2.33 0-3.49 0c-1.22 0-2.45 0-3.67 0c-.35 0-.7 0-1.05 0c-.29 0-.58 0-.87-.01c-.23-.01-.46-.04-.69-.06c-.35-.03-.7-.06-1.05-.1c-1.56-.16-3.12-.35-4.68-.58c-5.7-.84-11.33-2.08-16.96-3.3l0 -7.5c4.57 1.21 9.12 2.52 13.73 3.62c8.33 2 17.83 3.59 26.13 .69c2.83-.99 5.46-2.51 7.77-4.42c3.41-2.83 6.1-6.41 8.46-10.13z" /></svg>
      <span className="sm:max-lg:hidden">{name}</span>
    </DropdownMenuTrigger>
    <DropdownMenuContent className="w-auto min-w-52" sideOffset={8}>
      {SITES.map((site) => site.name === name
        ? <DropdownMenuItem key={site.path} aria-current="page">{site.name}<Check className="ml-auto" /></DropdownMenuItem>
        : <DropdownMenuItem key={site.path} render={<a href={site.path} />}>{site.name}</DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>
);

function useTheme(): { dark: boolean; flip: () => void } {
  const [dark, setDark] = useState(() => localStorage.getItem('theme') === 'dark');
  const flip = () => {
    document.documentElement.classList.toggle('dark', !dark);
    localStorage.setItem('theme', dark ? 'light' : 'dark');
    setDark(!dark);
  };
  return { dark, flip };
}

function ThemeButton() {
  const { dark, flip } = useTheme();
  return <Button variant="ghost" size="icon" aria-label={dark ? '换成浅色' : '换成深色'} onClick={flip}>{dark ? <Sun /> : <Moon />}</Button>;
}

function PersonMenu({ person: { name, note, onSignOut } }: { person: Person }) {
  const { dark, flip } = useTheme();
  return (
    <DropdownMenu>
      {name === null ? <DropdownMenuTrigger render={<Button variant="ghost" size="icon-pill" aria-label="没有签入" />}><UserRound /></DropdownMenuTrigger>
        : <DropdownMenuTrigger render={<Button variant="ghost" size="pill" className="border-0 px-4.5" />}>{name}</DropdownMenuTrigger>}
      <DropdownMenuContent align="end" className="w-auto min-w-52" sideOffset={8}>
        <DropdownMenuGroup>
          {note !== null && <DropdownMenuLabel>{note}</DropdownMenuLabel>}
          <DropdownMenuItem className="min-h-11" onClick={flip}>{dark ? <Sun /> : <Moon />}{dark ? '换成浅色' : '换成深色'}</DropdownMenuItem>
          {name !== null && <DropdownMenuItem className="min-h-11" disabled={onSignOut === null} onClick={() => onSignOut?.()}><LogOut />签出</DropdownMenuItem>}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
