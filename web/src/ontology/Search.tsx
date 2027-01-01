// 页头上的搜索，四页都能用。名称、别的说法、代码里的名字、枚举的取值都搜得到，选中就打开。
import { useEffect, useMemo, useState } from 'react';
import { Search as SearchIcon } from 'lucide-react';
import type { Ontology } from '../../../src/api.ts';
import { Button } from '#ui/button';
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList, ComboboxTrigger } from '#ui/combobox';
import { entriesOf, search, type Hit } from './search.ts';

const KEYS = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘K' : 'Ctrl K';

export function Search({ ontology }: { ontology: Ontology }) {
  const entries = useMemo(() => entriesOf(ontology), [ontology]);
  const [isOpen, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  useEffect(() => {
    const open = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'k' || !(e.metaKey || e.ctrlKey)) return;
      e.preventDefault();
      setOpen(true);
    };
    addEventListener('keydown', open);
    return () => removeEventListener('keydown', open);
  }, []);
  const turn = (next: boolean) => {
    setOpen(next);
    setQuery('');
  };
  return (
    <Combobox items={search(entries, query)} filter={null} autoHighlight value={null} itemToStringLabel={(hit: Hit) => hit.label} open={isOpen} onOpenChange={turn}
      onValueChange={(hit: Hit | null) => { if (hit) { location.hash = hit.href; turn(false); } }}
      inputValue={query} onInputValueChange={(text, { reason }) => { if (reason === 'input-change') setQuery(text); }}>
      <ComboboxTrigger showIcon={false} aria-label="搜索" render={<Button variant="outline" size="pill" className="gap-2.5 bg-transparent px-4 text-sm font-normal" />}>
        <SearchIcon />搜<span className="text-muted-foreground max-md:hidden">{KEYS}</span>
      </ComboboxTrigger>
      <ComboboxContent align="end" className="w-[min(22rem,calc(100vw-2.5rem))]">
        <ComboboxInput aria-label="搜索" placeholder="类、属性、说法" showTrigger={false} className="h-11!" />
        {query.trim() === '' ? <div className="h-1.5" /> : (
          <>
            <ComboboxEmpty>没有找到</ComboboxEmpty>
            <ComboboxList>
              {(hit: Hit) => (
                <ComboboxItem key={hit.href + hit.name} value={hit} className="pr-3">
                  {hit.label}{hit.via && <span className="text-xs font-normal text-muted-foreground">{hit.via}</span>}
                  <span className="ml-auto text-xs font-normal whitespace-nowrap text-muted-foreground">{hit.kind}</span>
                </ComboboxItem>
              )}
            </ComboboxList>
          </>
        )}
      </ComboboxContent>
    </Combobox>
  );
}
