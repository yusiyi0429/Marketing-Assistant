// 照着 bank.ttl 和 mapping.ttl 现在的排版认出每一句，再往里面加。注释、对齐和先后都不动，所以不整个重新生成。
// 只认一种写法：一句从行首写起，到行尾的句点为止。认错了也写不坏：写之前要用 Fuseki 读出来核对，见 write.ts。
import type { Derivation } from '../semantic/vocabulary.ts';

export const BANK = 'ontology/bank.ttl';
export const MAPPING = 'ontology/mapping.ttl';
export const SHAPES = 'ontology/shapes.ttl';

/** 一句声明在第几行到第几行，从 0 数起，两头都算。 */
type Lines = { start: number; end: number };

export type Statement = Lines & {
  name: string;
  kind: 'class' | 'data' | 'object' | 'other';
  label: string;
  synonyms: string[];
  parent: string | null;
  domain: string | null;
  range: string | null;
  inverseOf: string | null;
  derivedFrom: string | null;
  definedIn: string | null;
  /** 自己写着的必须披露语，不算上级的。 */
  disclosure: string | null;
  /** 在哪一节：上面最近的那条分节线在第几行。 */
  section: number;
};

export const LITERAL = '"(?:[^"\\\\]|\\\\.)*"';
export const LITERALS = `${LITERAL}(?:@\\w+)?(?:\\s*,\\s*${LITERAL}(?:@\\w+)?)*`;
/** 去掉字符串里的字和行尾的注释，剩下的才是写法。 */
const syntaxOf = (text: string) => text.replace(new RegExp(LITERAL, 'g'), '""').replace(/(^|\s)#.*$/gm, '');

/** 从 start 起，这一句到第几行。 */
function endOf(lines: string[], start: number): number {
  const length = lines.slice(start).findIndex((line) => /\.\s*$/.test(syntaxOf(line)));
  return length < 0 ? lines.length - 1 : start + length;
}

const KINDS = { Class: 'class', DatatypeProperty: 'data', ObjectProperty: 'object' } as const;

export function readStatements(text: string): Statement[] {
  const lines = text.split('\n');
  let section = -1;
  return lines.flatMap((line, start): Statement[] => {
    if (/^# -{5,}/.test(line)) section = start;
    const name = /^:(\w+)\s/.exec(line)?.[1];
    if (name === undefined) return [];
    const end = endOf(lines, start);
    const body = lines.slice(start, end + 1).join('\n');
    const syntax = syntaxOf(body);
    const term = (predicate: string) => new RegExp(`\\s${predicate}\\s+:?((?:xsd:)?\\w+)`).exec(syntax)?.[1] ?? null;
    const literals = (predicate: string) =>
      [...(new RegExp(`\\s${predicate}\\s+(${LITERALS})`).exec(body)?.[1] ?? '').matchAll(new RegExp(LITERAL, 'g'))].map(([found]) => JSON.parse(found) as string);
    const type = /\sa\s+owl:(Class|DatatypeProperty|ObjectProperty)\b/.exec(syntax)?.[1] as keyof typeof KINDS | undefined;
    return [{
      name, start, end, section, kind: type ? KINDS[type] : 'other', label: literals('rdfs:label')[0] ?? name, synonyms: literals('skos:altLabel'),
      parent: term('rdfs:subClassOf'), domain: term('rdfs:domain'), range: term('rdfs:range'), inverseOf: term('owl:inverseOf'), derivedFrom: term(':derivedFrom'),
      definedIn: literals(':definedIn')[0] ?? null, disclosure: literals(':productDisclosure')[0] ?? null,
    }];
  });
}

/** 一张表的绑定。 */
export type TableMap = Lines & {
  table: string;
  class: string;
  /** 主语的模板。 */
  template: string;
  /** 具体类名取自哪一列，没有这种写法的是空的。 */
  classColumn: string | null;
  bound: { property: string; column: string }[];
};

export function readMaps(text: string): TableMap[] {
  const lines = text.split('\n');
  return lines.flatMap((line, start): TableMap[] => {
    if (!/^<#\w+>\s+a\s+rr:TriplesMap/.test(line)) return [];
    const end = endOf(lines, start);
    const body = lines.slice(start, end + 1).join('\n');
    const [, table] = /rr:tableName\s+"([^"]+)"/.exec(body) ?? [];
    const [, template, cls] = /rr:subjectMap\s+\[\s*rr:template\s+"([^"]+)"\s*;\s*rr:class\s+:(\w+)/.exec(body) ?? [];
    if (table === undefined || template === undefined || cls === undefined) return [];
    const objects = [...body.matchAll(/rr:predicate\s+(\S+)\s*;\s*rr:objectMap\s+\[\s*rr:(column|template)\s+"([^"]+)"/g)]
      .map(([, predicate, how, value]) => ({ predicate: predicate!, column: how === 'column' ? value! : /\{(\w+)\}/.exec(value!)?.[1] ?? '' }));
    return [{
      table, class: cls, template, start, end, classColumn: objects.find((o) => o.predicate === 'rdf:type')?.column ?? null,
      bound: objects.filter((o) => o.predicate.startsWith(':')).map(({ predicate, column }) => ({ property: predicate.slice(1), column })),
    }];
  });
}

// ---------- 加一句声明 ----------

/** 要加进 bank.ttl 的一条。名字都已经是本体里的，写完拿它和读出来的核对。 */
export type Declaration = { name: string; label: string; comment: string | null; /** 写在声明上面的注释。 */ notes: string[] } & (
  | { kind: 'class'; parent: string | null; definedIn: string | null }
  | { kind: 'data' | 'object'; domain: string; range: string | null; unit: string | null; inverseOf: string | null; derived: { from: string; by: Derivation } | null }
);

const isProperty = (s: Statement) => s.kind === 'data' || s.kind === 'object';

/** 一个类和它的全部上级，近的在前。 */
export function lineage(statements: Pick<Statement, 'name' | 'parent'>[], name: string | null): string[] {
  const found: string[] = [];
  for (let at = name; at !== null && !found.includes(at); at = statements.find((s) => s.name === at)?.parent ?? null) found.push(at);
  return found;
}

/** 写在哪一句后面：和它最像的那一组的最后一句。 */
function neighbor(d: Declaration, all: Statement[]): Statement {
  const last = (is: (s: Statement) => boolean) => all.findLast(is);
  const classes = all.filter((s) => s.kind === 'class');
  if (d.kind === 'class') {
    if (d.definedIn !== null) return classes.findLast((s) => s.definedIn !== null) ?? classes.at(-1)!;
    // 有上级的，跟在上级和它现有的下级后面；没有的，跟在第一节的类后面
    if (d.parent !== null) {
      const family = classes.filter((s) => lineage(all, s.name).includes(d.parent!));
      return family.findLast((s) => s.definedIn === null) ?? family.at(-1)!; // 一家子都是客群的，也跟在后面
    }
    return classes.findLast((s) => s.section === classes[0]!.section)!;
  }
  if (d.derived) return last((s) => s.derivedFrom !== null) ?? last(isProperty)!;
  if (d.inverseOf !== null) return last((s) => s.inverseOf !== null) ?? last(isProperty)!;
  for (const owner of lineage(all, d.domain)) {
    // 没有写 rdfs:range 的几个上面另有一句说明，不插到它们中间
    const own = all.filter((s) => isProperty(s) && s.domain === owner && s.range !== null && s.inverseOf === null && s.derivedFrom === null);
    if (own.length > 0) return own.findLast((s) => s.section === own[0]!.section)!;
  }
  return last((s) => isProperty(s) && s.inverseOf === null && s.derivedFrom === null)!;
}

export const said = (text: string) => `${JSON.stringify(text)}@zh`;
const ref = (name: string) => (name.startsWith('xsd:') ? name : `:${name}`);

function sentence(d: Declaration, width: number): string[] {
  const head = `:${d.name}`.padEnd(width);
  const label = `rdfs:label ${said(d.label)}`;
  const comment = d.comment === null ? [] : [`rdfs:comment ${said(d.comment)}`];
  const rows = d.kind === 'class'
    ? [
      [`${head} a owl:Class`, ...(d.parent === null ? [] : [`rdfs:subClassOf :${d.parent}`]), ...(d.definedIn === null ? [label] : [])].join(' ; '),
      ...(d.definedIn === null ? [] : [label]), ...comment, ...(d.definedIn === null ? [] : [`:definedIn ${JSON.stringify(d.definedIn)}`]),
    ]
    : [
      [
        `${head} a owl:${d.kind === 'data' ? 'DatatypeProperty' : 'ObjectProperty'}`, ...(d.inverseOf === null ? [] : [`owl:inverseOf :${d.inverseOf}`]), `rdfs:domain :${d.domain}`,
        ...(d.range === null ? [] : [`rdfs:range ${ref(d.range)}`]), label, ...(d.unit === null ? [] : [`:unit ${said(d.unit)}`]),
      ].join(' ; '),
      ...comment, ...(d.derived ? [`:derivedFrom :${d.derived.from} ; :derivation ${JSON.stringify(d.derived.by)}`] : []),
    ];
  return `${rows.join(' ;\n    ')} .`.split('\n');
}

const insert = (lines: string[], after: number, added: string[]) => [...lines.slice(0, after + 1), ...added, ...lines.slice(after + 1)].join('\n');

export function declare(bank: string, d: Declaration): string {
  const near = neighbor(d, readStatements(bank));
  const lines = bank.split('\n');
  // 名字后面补空格，和上一句的 a 对齐
  const width = /^:\w+\s*(?=\sa\s)/.exec(lines[near.start]!)?.[0].length ?? 0;
  return insert(lines, near.end, [...d.notes.map((note) => `# ${note}`), ...sentence(d, width)]);
}

/** 给一条加一个同义词。已经有同义词的接在后面，没有的写在标签后面。 */
export function addSynonym(bank: string, name: string, phrase: string): string {
  const { start, end } = readStatements(bank).find((s) => s.name === name)!;
  const lines = bank.split('\n');
  const body = lines.slice(start, end + 1).join('\n');
  const list = new RegExp(`\\sskos:altLabel\\s+${LITERALS}`).exec(body);
  const at = list ?? new RegExp(`\\srdfs:label\\s+${LITERALS}`).exec(body)!;
  const cut = at.index + at[0].length;
  return [...lines.slice(0, start), `${body.slice(0, cut)}${list ? ' , ' : ' ; skos:altLabel '}${said(phrase)}${body.slice(cut)}`, ...lines.slice(end + 1)].join('\n');
}

// ---------- 加一处绑定 ----------

/** 列写在列的后面，关系写在最后一处的前面：最后一处以句点收尾，跟在它后面就要改它。 */
export function bind(mapping: string, table: string, property: string, target: { column: string } | { template: string }): string {
  const { start, end } = readMaps(mapping).find((m) => m.table === table)!;
  const lines = mapping.split('\n');
  const own = lines.slice(start, end + 1);
  const isOpen = (line: string) => /;\s*$/.test(syntaxOf(line));
  const first = own.findIndex((line) => line.includes('rr:predicateObjectMap'));
  if ('template' in target) {
    const last = own.findLastIndex((line) => line.includes('rr:predicateObjectMap'));
    return insert(lines, start + last - 1, [`    rr:predicateObjectMap [ rr:predicate :${property} ;`, `        rr:objectMap [ rr:template ${JSON.stringify(target.template)} ; rr:termType rr:IRI ] ] ;`]);
  }
  const column = own.findLastIndex((line) => line.includes('rr:column') && isOpen(line));
  const width = column < 0 ? 0 : own[column]!.indexOf('rr:objectMap') - '    rr:predicateObjectMap [ '.length - 1;
  const predicate = `rr:predicate :${property} ;`.padEnd(width);
  return insert(lines, start + (column < 0 ? first - 1 : column), [`    rr:predicateObjectMap [ ${predicate} rr:objectMap [ rr:column ${JSON.stringify(target.column)} ] ] ;`]);
}
