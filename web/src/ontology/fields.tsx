// 填表用的两样：一项的标题和框，从本体里选一条。采纳候选和改定义共用。
import type { ReactNode } from 'react';
import type { Extracted } from '../../../src/api.ts';
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from '#ui/combobox';

export const Field = ({ label, wide = false, children }: { label: string; wide?: boolean; children: ReactNode }) => (
  <label className={`block ${wide ? 'sm:col-span-2' : ''}`}><span className="mb-1.5 block pl-3 text-xs font-medium text-muted-foreground">{label}</span>{children}</label>
);

type Term = Pick<Extracted['terms'][number], 'name' | 'label'>;
/** 从本体里选一条，中文名和英文名都搜得到。 */
export function TermPicker({ label, terms, value, onChange, canClear = false, autoFocus = false, className = '' }: {
  label: string; terms: Term[]; value: string | null; onChange: (name: string | null) => void; canClear?: boolean; autoFocus?: boolean; className?: string;
}) {
  return (
    <Combobox items={terms} value={terms.find((t) => t.name === value) ?? null} onValueChange={(t: Term | null) => onChange(t?.name ?? null)} autoHighlight
      itemToStringLabel={(t: Term) => t.label} filter={(t: Term, query: string) => [t.label, t.name].some((text) => text.toLowerCase().includes(query.trim().toLowerCase()))}>
      <ComboboxInput aria-label={label} autoFocus={autoFocus} showClear={canClear && value !== null} className={`h-11 ${className}`} />
      <ComboboxContent>
        <ComboboxEmpty>没有这一条</ComboboxEmpty>
        <ComboboxList>{(t: Term) => <ComboboxItem key={t.name} value={t}>{t.label}<span className="ml-auto text-xs font-normal text-muted-foreground">{t.name}</span></ComboboxItem>}</ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
