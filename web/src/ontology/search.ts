// 搜索：名称、别的说法、代码里的名字、枚举的取值，都找得到。
import type { Ontology } from '../../../src/api.ts';
import { itemAt, nameOf, SUBJECT, termAt } from './places.ts';

/** words 是名称以外也能搜到它的说法。 */
export type Entry = { label: string; kind: string; name: string; href: string; words: string[] };
export type Hit = Entry & { /** 不是靠名称搜到的，写明是哪个说法。 */ via: string | null };

export function entriesOf({ classes, properties, relations, functions, policies, campaigns, actions }: Ontology): Entry[] {
  const labelOf = (cls: string) => classes.find((c) => c.name === cls)?.label ?? cls;
  return [
    ...classes.map(({ name, label, synonyms, parent }) => ({ name, label, kind: parent === SUBJECT ? '客群' : '类', href: termAt(name), words: synonyms })),
    ...properties.map(({ name, label, synonyms, of }) => ({ name, label, kind: `${labelOf(of)}的属性`, href: termAt(name), words: synonyms })),
    ...properties.flatMap((p) => p.values.map(({ code, label }) => ({ name: code, label, kind: `${p.label}的取值`, href: termAt(p.name), words: [] }))),
    ...relations.map(({ name, label, synonyms, of }) => ({ name, label, kind: `${labelOf(of)}的关系`, href: termAt(name), words: synonyms })),
    ...functions.map(({ name, label, initial }) => ({ name, label: nameOf(label), kind: '函数', href: itemAt('functions', name, initial), words: [] })),
    ...actions.map(({ name, label }) => ({ name, label, kind: '动作', href: itemAt('actions', name), words: [] })),
    ...policies.map(({ name, label }) => ({ name, label, kind: '策略', href: termAt(name), words: [] })),
    ...campaigns.map(({ name, label, rule }) => ({ name, label, kind: '活动', href: termAt(name), words: [rule] })),
  ];
}

/** 名称对得上的在前，开头对得上的在前。一样的照原来的先后。 */
export function search(entries: Entry[], query: string, limit = 8): Hit[] {
  const wanted = query.trim().toLowerCase();
  if (wanted === '') return [];
  const closeness = (text: string) => { const at = text.toLowerCase().indexOf(wanted); return at < 0 ? 3 : at > 0 ? 2 : text.length === wanted.length ? 0 : 1; };
  return entries.map((entry) => {
    const others = [...entry.words, entry.name];
    const byLabel = closeness(entry.label);
    const via = byLabel < 3 ? null : others.toSorted((a, b) => closeness(a) - closeness(b))[0]!;
    return { entry, via, rank: via === null ? byLabel : closeness(via) + 0.5 };
  }).filter(({ rank }) => rank < 3).sort((a, b) => a.rank - b.rank).slice(0, limit).map(({ entry, via }) => ({ ...entry, via }));
}
