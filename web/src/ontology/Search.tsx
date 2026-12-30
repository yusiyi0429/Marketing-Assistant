// 搜索框。名称、别的说法、代码里的名字、枚举的取值都搜得到，选中就打开。
import { useEffect, useMemo, useRef, useState } from 'react';
import { Search as SearchIcon } from 'lucide-react';
import type { Ontology } from '../../../src/api.ts';
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList, useComboboxAnchor } from '#ui/combobox';
import { InputGroupAddon } from '#ui/input-group';
import { Kbd } from '#ui/kbd';
import { entriesOf, search, type Hit } from './search.ts';

const KEYS = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘K' : 'Ctrl K';

export function Search({ ontology, className }: { ontology: Ontology; className: string }) {
  const entries = useMemo(() => entriesOf(ontology), [ontology]);
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const box = useComboboxAnchor();
  useEffect(() => {
    const focus = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'k' || !(e.metaKey || e.ctrlKey)) return;
      e.preventDefault();
      input.current?.focus();
    };
    addEventListener('keydown', focus);
    return () => removeEventListener('keydown', focus);
  }, []);
  const open = (hit: Hit | null) => {
    if (hit === null) return;
    location.hash = hit.href;
    setQuery('');
    input.current?.blur();
  };
  return (
    <Combobox items={search(entries, query)} filter={null} autoHighlight value={null} onValueChange={open} itemToStringLabel={(hit: Hit) => hit.label}
      inputValue={query} onInputValueChange={(text, { reason }) => { if (reason === 'input-change') setQuery(text); }}>
      <div ref={box} className={className}>
        <ComboboxInput ref={input} aria-label="搜索" placeholder="类、属性、说法" showTrigger={false} className="h-11 bg-card shadow-sm shadow-shade/10">
          <InputGroupAddon><SearchIcon /></InputGroupAddon>
          <InputGroupAddon align="inline-end" className="max-lg:hidden"><Kbd>{KEYS}</Kbd></InputGroupAddon>
        </ComboboxInput>
      </div>
      {query.trim() !== '' && (
        <ComboboxContent anchor={box}>
          <ComboboxEmpty>没有找到</ComboboxEmpty>
          <ComboboxList>
            {(hit: Hit) => (
              <ComboboxItem key={hit.href + hit.name} value={hit} className="pr-3">
                {hit.label}{hit.via && <span className="text-xs font-normal text-muted-foreground">{hit.via}</span>}
                <span className="ml-auto text-xs font-normal whitespace-nowrap text-muted-foreground">{hit.kind}</span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      )}
    </Combobox>
  );
}
