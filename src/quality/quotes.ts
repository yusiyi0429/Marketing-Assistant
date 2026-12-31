// 从活动文档采纳来的定义，出处用注释写在声明上面：# campaign_docs/<活动>.md：“原句”。文档改了，原句可能就不在了。
import type { Files } from '../engine/release.ts';
import { squeeze } from '../rules/compile.ts';
import type { Problem } from '../rules/load.ts';

const NOTE = /^#\s*(campaign_docs\/\S+?\.md)：“(.+)”\s*$/;

/** 注释里的原句，在它写明的那份文档里要逐字找得到，和口径的引文一样，空白压成一个空格再比。 */
export function lostQuotes(files: Files, docs: Files): Problem[] {
  return Object.entries(files).filter(([file]) => file.startsWith('ontology/')).flatMap(([file, text]) => text.split('\n').flatMap((line, i) => {
    const [, doc, quote] = NOTE.exec(line) ?? [];
    if (doc === undefined || squeeze(docs[doc] ?? '').includes(squeeze(quote!))) return [];
    return [{ file, line: i + 1, at: '出处', message: docs[doc] === undefined ? `没有 ${doc} 这份文档` : `${doc} 里找不到这一句：${quote}` }];
  }));
}
