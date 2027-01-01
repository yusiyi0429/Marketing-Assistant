// 活动文档照固定的样子写：五节的标题和先后不变，名称、权益、披露语和本体里的一字不差。页面按标题找内容，写得不一样，客户经理看到的就和在跑的口径对不上。
// 起止日期、最低风险等级、卖哪几款、名额不在这里查，新文档可能写成“月底”“稳健型”。仓库里的这几样由测试管。
import { basename } from 'node:path';
import type { ActivityDoc } from '../agents/draft-check.ts';
import type { Files } from '../engine/release.ts';
import { Rejected } from '../rejected.ts';
import { squeeze } from '../rules/compile.ts';
import type { Problem } from '../rules/load.ts';
import type { Campaign } from '../semantic/campaigns.ts';

const SECTIONS = ['一、活动时间', '二、目标客群', '三、活动权益', '四、必须披露语', '五、注意事项'] as const;
type Section = (typeof SECTIONS)[number];

/** 活动文档在仓库里的路径，和口径文件同名。 */
export const docOf = ({ definedIn }: Pick<Campaign, 'definedIn'>): string => `campaign_docs/${basename(definedIn, '.yaml')}.md`;

/** 全部二级标题，照文档里的先后。 */
const titlesIn = (text: string): string[] => [...text.matchAll(/^## (.+)$/gm)].map((m) => m[1]!.trim());
export const hasSection = ({ text }: ActivityDoc, title: Section): boolean => titlesIn(text).includes(title);

/** 一节的正文，不带标题。 */
export function sectionOf({ path, text }: ActivityDoc, title: Section): string {
  const section = text.split(/^## /m).find((s) => s.startsWith(title));
  if (section === undefined) throw new Rejected(409, `${path} 里没有“${title}”这一节`);
  return section.slice(title.length).trim();
}

/** 每个活动都要有文档，五节齐全，活动事实里的原话逐字找得到。 */
export function docProblems(campaigns: Campaign[], docs: Files): Problem[] {
  return campaigns.flatMap((c) => {
    const file = docOf(c);
    const text = docs[file];
    const problem = (at: string, message: string): Problem => ({ file, line: null, at, message });
    if (text === undefined) return [problem('', `没有这份文档。${c.label}（${c.name}）的口径是 ${c.definedIn}，活动文档要同名`)];

    const titles = titlesIn(text);
    const wanted: readonly string[] = SECTIONS;
    const missing = wanted.filter((title) => !titles.includes(title));
    const extra = titles.filter((title, i) => !wanted.includes(title) || titles.indexOf(title) < i);
    const isShuffled = missing.length === 0 && extra.length === 0 && titles.join() !== wanted.join();
    const facts = [['名称', c.label], ['权益', c.benefit], ['披露语', c.mandatoryDisclosure]] as const;
    return [
      ...missing.map((title) => problem('二级标题', `缺“${title}”这一节`)),
      ...extra.map((title) => problem('二级标题', `多了一个“${title}”，只能是这五个：${wanted.join(' ')}`)),
      ...(isShuffled ? [problem('二级标题', `五节的先后不对，要照这样排：${wanted.join(' ')}`)] : []),
      ...facts.flatMap(([what, quote]) => (quote === null || squeeze(text).includes(squeeze(quote)) ? [] : [problem(what, `找不到本体里写的${what}：${quote}`)])),
    ];
  });
}
