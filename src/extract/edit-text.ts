// 改文件里已有的一条定义：只换那一句里要改的地方，注释、排版、先后都不动。约定见实施计划第 16 节的“在页面上改定义”。
// 不碰磁盘，不查库。改得对不对由 write.ts 用 Fuseki 读出来核对。
import type { TermFields } from '../api.ts';
import type { Files } from '../engine/release.ts';
import type { Derivation } from '../semantic/vocabulary.ts';
import { BANK, LITERAL, LITERALS, readStatements, said, SHAPES } from './ontology-text.ts';

/** 一处改动。name 是哪一句，整个文件都换的是空的。was 是改之前的原文，写的时候对不上就不写。 */
export type Piece = { file: string; name: string | null; was: string; now: string };

/** 同样长的一份，字符串里的字换成下划线，注释换成空格。在它上面找位置，不会找到字符串和注释里去。 */
const maskOf = (text: string): string => text.replace(new RegExp(`${LITERAL}|(^|\\s)#.*$`, 'gm'), (found) => (found.startsWith('"') ? `"${'_'.repeat(found.length - 2)}"` : ' '.repeat(found.length)));

type Span = { start: number; end: number };

/** 那一句在文件的哪里。shapes.ttl 里是一个属性的那一对方括号，名字写成“类.属性”。 */
function spanOf(text: string, file: string, name: string | null): Span | null {
  if (name === null) return { start: 0, end: text.length };
  if (file === BANK) {
    const found = readStatements(text).find((s) => s.name === name);
    if (!found) return null;
    const lines = text.split('\n');
    const start = lines.slice(0, found.start).reduce((n, line) => n + line.length + 1, 0);
    return { start, end: start + lines.slice(found.start, found.end + 1).join('\n').length };
  }
  const [cls, property] = name.split('.');
  const mask = maskOf(text);
  for (const shape of mask.matchAll(/^:\w+\s+a\s+sh:NodeShape[^]*?\s\.[ \t]*$/gm)) {
    if (!new RegExp(`sh:targetClass\\s+:${cls}\\s`).test(shape[0])) continue;
    for (const own of shape[0].matchAll(/\[[^\]]*\]/g)) {
      if (new RegExp(`sh:path\\s+:${property}\\s`).test(own[0])) return { start: shape.index + own.index, end: shape.index + own.index + own[0].length };
    }
  }
  return null;
}

/** 那一句现在怎么写。没有的返回空。 */
export function textOf(files: Files, file: string, name: string | null): string | null {
  const text = files[file];
  const span = text === undefined ? null : spanOf(text, file, name);
  return span && text!.slice(span.start, span.end);
}

/** 换掉一处。调用之前要核对过原文。 */
export function replaced(files: Files, { file, name, now }: Piece): Files {
  const { start, end } = spanOf(files[file]!, file, name)!;
  return { ...files, [file]: files[file]!.slice(0, start) + now + files[file]!.slice(end) };
}

// ---------- 一句里的一项 ----------

type Item = Span & { /** 只是值的那一段。 */ value: Span };
/** value 是值的写法，照遮住以后的样子认。 */
function itemIn(text: string, predicate: string, value: string): Item | null {
  const found = new RegExp(`\\s*;\\s*${predicate}\\s+(${value})`).exec(maskOf(text));
  if (!found) return null;
  const end = found.index + found[0].length;
  return { start: found.index, end, value: { start: end - found[1]!.length, end } };
}
/** 换掉值，去掉这一项（next 是空的），或者写在 after 里最靠后的那一项后面。 */
function withItem(text: string, predicate: string, value: string, next: string | null, after: [predicate: string, value: string][], gap = ' ; '): string {
  const item = itemIn(text, predicate, value);
  if (item) return next === null ? text.slice(0, item.start) + text.slice(item.end) : text.slice(0, item.value.start) + next + text.slice(item.value.end);
  if (next === null) return text;
  const at = Math.max(...after.map(([p, v]) => itemIn(text, p, v)?.end ?? -1));
  if (at < 0) throw new Error(`这一句里没有 ${after[0]![0]}：${text}`);
  return `${text.slice(0, at)}${gap}${predicate} ${next}${text.slice(at)}`;
}

const LABEL: [string, string] = ['rdfs:label', LITERALS];
const UNIT: [string, string] = [':unit', LITERALS];
const SYNONYMS: [string, string] = ['skos:altLabel', LITERALS];
const COMMENT: [string, string] = ['rdfs:comment', LITERALS];
const PARENT: [string, string] = ['rdfs:subClassOf', ':\\w+'];
const DERIVATION: [string, string] = [':derivation', LITERAL];
const NUMBER = '[-+.\\d]+';
const PATH: [string, string] = ['sh:path', ':\\w+'];
const REQUIRED: [string, string] = ['sh:minCount', '\\d+'];
const LEAST: [string, string] = ['sh:minInclusive', NUMBER];
const MOST: [string, string] = ['sh:maxInclusive', NUMBER];

const valueIn = (text: string, [predicate, value]: [string, string]): string | null => {
  const found = itemIn(text, predicate, value);
  return found && text.slice(found.value.start, found.value.end);
};
const literalsIn = (text: string, item: [string, string]): string[] => [...(valueIn(text, item) ?? '').matchAll(new RegExp(LITERAL, 'g'))].map(([found]) => JSON.parse(found) as string);

// ---------- 填表能改的 ----------

const NUMERIC = ['xsd:integer', 'xsd:decimal'];

/** 类、属性、关系、客群、取值的英文名对应的那几项。没有的项就是不能改。不是这几样的返回空。 */
export function readTerm(files: Files, name: string): TermFields | null {
  const statement = readStatements(files[BANK]!).find((s) => s.name === name);
  const text = textOf(files, BANK, name);
  if (!statement || text === null) return null;
  const { kind, domain, range, derivedFrom, definedIn } = statement;
  if (kind === 'other' && itemOfValue(text) === null) return null;
  const limits = domain === null ? null : textOf(files, SHAPES, `${domain}.${name}`);
  const isNumeric = range !== null && NUMERIC.includes(range);
  const unit = literalsIn(text, UNIT)[0] ?? null;
  const numberIn = (item: [string, string]) => { const found = valueIn(limits!, item); return found === null ? null : Number(found); };
  return {
    label: literalsIn(text, LABEL)[0] ?? '', synonyms: literalsIn(text, SYNONYMS), comment: literalsIn(text, COMMENT)[0] ?? null,
    ...((kind === 'class' && definedIn === null) || isNumeric || unit !== null ? { unit } : {}),
    ...(kind === 'class' && definedIn === null ? { parent: valueIn(text, PARENT)?.slice(1) ?? null } : {}),
    ...(derivedFrom === null ? {} : { derivation: literalsIn(text, DERIVATION)[0] as Derivation }),
    ...(limits === null ? {} : { limits: { required: Number(valueIn(limits, REQUIRED) ?? 0) > 0, range: isNumeric ? { min: numberIn(LEAST), max: numberIn(MOST) } : null } }),
  };
}
/** 取值的那一句以 :valueOf 开头。 */
const itemOfValue = (text: string) => /^:\w+\s+:valueOf\s/.exec(text);

/** 照填的改。没有变的那几项一个字都不动。 */
export function rewriteTerm(files: Files, name: string, next: TermFields): Piece[] {
  const was = readTerm(files, name)!;
  const isSame = (key: keyof TermFields) => JSON.stringify(was[key]) === JSON.stringify(next[key]);
  const sentence = textOf(files, BANK, name)!;
  let text = sentence;
  if (!isSame('label')) text = withItem(text, ...LABEL, said(next.label), []);
  if (!isSame('unit')) text = withItem(text, ...UNIT, next.unit ? said(next.unit) : null, [LABEL]);
  if (!isSame('synonyms')) text = withItem(text, ...SYNONYMS, next.synonyms.length === 0 ? null : next.synonyms.map(said).join(' , '), [LABEL, UNIT]);
  if (!isSame('comment')) text = withItem(text, ...COMMENT, next.comment === null ? null : said(next.comment), [LABEL, UNIT, SYNONYMS], ' ;\n    ');
  if (!isSame('parent') && next.parent) {
    text = itemIn(text, ...PARENT) ? withItem(text, ...PARENT, `:${next.parent}`, []) : text.replace(/^(:\w+\s+a\s+owl:Class)/, `$1 ; rdfs:subClassOf :${next.parent}`);
  }
  if (!isSame('derivation')) text = withItem(text, ...DERIVATION, JSON.stringify(next.derivation), []);
  const pieces: Piece[] = [{ file: BANK, name, was: sentence, now: text }];
  if (next.limits && !isSame('limits')) {
    const own = `${readStatements(files[BANK]!).find((s) => s.name === name)!.domain}.${name}`;
    const limits = textOf(files, SHAPES, own)!;
    // sh:path 前面是方括号，不是分号，补一个好照同一种写法找
    let line = limits.replace(/^\[/, ';');
    line = withItem(line, ...REQUIRED, next.limits.required ? '1' : null, [PATH]);
    if (next.limits.range) {
      const { min, max } = next.limits.range;
      line = withItem(line, ...LEAST, min === null ? null : String(min), [PATH, REQUIRED]);
      line = withItem(line, ...MOST, max === null ? null : String(max), [PATH, REQUIRED, LEAST]);
    }
    pieces.push({ file: SHAPES, name: own, was: limits, now: line.replace(/^;/, '[') });
  }
  return pieces.filter((p) => p.was !== p.now);
}
