// 没有在谈的时候看的是哪一页，写在地址里，刷新和后退都还在：首页是 #/，名单是 #/活动的英文名。客户号不写进去。

/** 两个入口，页头左上角换。 */
export const SITES = [{ name: '客户经理工作台', path: '/' }, { name: '本体平台', path: '/ontology' }] as const;

export const HOME = '#/';
export const listAt = (campaign: string): string => `#/${campaign}`;
/** 看的是哪个活动的名单，空的是首页。 */
export const campaignAt = (hash: string): string | null => /^#\/(\w+)$/.exec(hash)?.[1] ?? null;

/** 从这一位往下排的几位，到底了再从头接上，不含这一位。谈完一位回到名单，第一个还在名单里的就是下一位。 */
export function following(ids: string[], id: string): string[] {
  const at = ids.indexOf(id);
  return at < 0 ? ids : [...ids.slice(at + 1), ...ids.slice(0, at)];
}
