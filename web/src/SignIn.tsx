// 签入：输入工号或姓名，选是哪一位。只认人，没有口令。
import { useState } from 'react';
import { Search } from 'lucide-react';
import type { Operator } from '../../src/api.ts';
import { Avatar, AvatarFallback } from '#ui/avatar';
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList, useComboboxAnchor } from '#ui/combobox';
import { InputGroupAddon } from '#ui/input-group';
import { matching } from './operators.ts';

/** none 是搜不到时怎么说，两个入口签入的不是同一批人。 */
export function SignIn({ operators, none = '没有这位客户经理', trouble, onPick }: { operators: Operator[]; none?: string; trouble: string | null; onPick: (id: string) => void }) {
  const [query, setQuery] = useState('');
  const box = useComboboxAnchor();
  return (
    <main className="flex flex-1 flex-col items-center gap-10 px-4 pt-[22dvh] pb-12">
      <h1 className="animate-in font-heading text-[2.5rem] leading-[1.4] duration-500 fade-in">签入</h1>
      <Combobox items={matching(operators, query)} filter={null} autoHighlight value={null} onValueChange={(picked: Operator | null) => { if (picked) onPick(picked.id); }}
        itemToStringLabel={(o: Operator) => o.name} inputValue={query} onInputValueChange={(text, { reason }) => { if (reason === 'input-change') setQuery(text); }}>
        <div ref={box} className="w-full max-w-md animate-in duration-500 fade-in slide-in-from-bottom-4">
          <ComboboxInput autoFocus aria-label="工号或姓名" placeholder="工号或姓名" showTrigger={false} className="h-16 rounded-full border-rule bg-card pl-3 text-lg dark:bg-card [&_input]:h-full [&_input]:text-lg">
            <InputGroupAddon><Search className="size-5" /></InputGroupAddon>
          </ComboboxInput>
        </div>
        <ComboboxContent anchor={box} sideOffset={10} className="rounded-none border border-rule shadow-none ring-0">
          <ComboboxEmpty className="py-5">{none}</ComboboxEmpty>
          <ComboboxList className="max-h-[min(24rem,var(--available-height))] p-2">
            {(o: Operator) => (
              <ComboboxItem key={o.id} value={o} className="rounded-full py-1.5 pr-5 pl-1.5 text-base">
                <Avatar><AvatarFallback className="bg-secondary">{o.name[0]}</AvatarFallback></Avatar>{o.name}
                <span className="ml-auto text-sm font-normal text-muted-foreground">{o.id}</span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {trouble !== null && <p role="alert" className="text-sm text-destructive">{trouble}</p>}
    </main>
  );
}
