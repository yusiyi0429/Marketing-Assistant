// 一个活动，客户经理打之前要知道的，和客户可能会问的。从活动文档、本体和产品目录里拼，不调用模型。见实施计划第 10.2 节。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Pool } from 'pg';
import type { ActivityDoc } from '../agents/draft-check.ts';
import type { Guide } from '../api.ts';
import { ROOT } from '../config.ts';
import { onRelease } from '../engine/evaluate.ts';
import { devStack } from '../engine/processes.ts';
import { yuan } from '../inquiry/fit.ts';
import { docOf, sectionOf } from '../quality/docs.ts';
import { Rejected } from '../rejected.ts';
import { formatNumber } from '../rules/readback.ts';
import type { Campaign } from '../semantic/campaigns.ts';
import type { Semantics } from '../semantic/semantics.ts';
import { quotaLeft } from './standing.ts';

/** 活动卖的一款产品，没有起购金额的是空的。 */
export type Sold = { name: string; min_amount: number | null };

/** 注意事项里程序已经管住的几类。认不出来的照样列：多一条只是啰嗦，少一条客户经理就不知道。 */
const HANDLED = [
  /谢绝营销/, // 频控写在同一句里
  /周岁/,
  /同时推荐|只推荐一个|只介绍(?:其中)?一个|不叠加|不和本活动放在同一次通话里讲/, // 互斥，同一通不讲
  /可以参加|同样适用|合计计算|月日均资产包含|从开户当天算起|测评|白金卡的客户/, // 谁符合条件
];
/** 一句一条，都是原话，只把“坐席”改成现在的叫法。“……办理，两个活动不同时推荐”只略去后半句。略去的写进评审报告，给人看有没有不该略去的。 */
export function notesIn(doc: ActivityDoc): { listed: string[]; skipped: string[] } {
  const notes = sectionOf(doc, '五、注意事项').replaceAll('坐席', '客户经理').split('\n').flatMap((line) => line.replace(/^- /, '').split(/(?<=。)|，(?=两个活动不同时推荐)/))
    .map((note) => note.replace(/。$/, '')).filter((note) => note !== '');
  const { listed = [], skipped = [] } = Object.groupBy(notes, (note) => (HANDLED.some((kind) => kind.test(note)) ? 'skipped' : 'listed'));
  return { listed, skipped };
}

const namesOf = (sold: Sold[]): string => sold.map((p) => p.name).join('、');
/** 活动自己写了多少起的照它：定投 100 元起，基金一次买要 1,000 元。没有写的照产品目录。 */
function minimumOf(benefit: string, sold: Sold[]): string | null {
  const own = benefit.split(/[，。]/).find((clause) => /元起[购存]?$/.test(clause));
  if (own !== undefined) return own;
  const priced = [...Map.groupBy(sold.filter((p) => p.min_amount !== null), (p) => p.min_amount!)];
  return priced.length === 0 ? null : priced.map(([minimum, same]) => `${same.length === sold.length ? '' : `${namesOf(same)} `}${yuan(minimum)}起购`).join('；');
}

/** left 是还剩几个名额，不限的不写。没有事实可以答的，不问。 */
export function guideOf(campaign: Campaign, { doc: text, sold, left }: { doc: string; sold: Sold[]; left: number | undefined }, { vocabulary }: Pick<Semantics, 'vocabulary'>): Guide {
  const doc = { path: docOf(campaign), text };
  // 第二段说的是卖哪几款和名额，下面另外答
  const [benefit] = sectionOf(doc, '三、活动权益').split('\n\n') as [string];
  const minimum = minimumOf(benefit, sold);
  const [, month, day] = campaign.validTo.split('-').map(Number);
  const sellsDeposits = sold.length > 0 && vocabulary.classes.get(campaign.class)!.ancestors.includes('DepositCampaign');
  return {
    before: notesIn(doc).listed,
    questions: [
      ...(sellsDeposits ? [{ ask: '利率多少？', say: '以当日公示为准。系统里没有利率，别报数字。' }] : []),
      ...(sold.length > 0 ? [{ ask: '有哪几款？', say: `${namesOf(sold)}。` }] : []),
      ...(minimum !== null ? [{ ask: '最少多少起？', say: `${minimum}。` }] : []),
      { ask: '活动到哪天？', say: `${month} 月 ${day} 日，含当天。${left === undefined ? '' : left === 0 ? '名额用完了。' : `名额还剩 ${formatNumber(left)} 个，用完为止。`}` },
      { ask: '有什么好处？', say: benefit },
      { ask: '为什么找我？', say: '就说符合这个活动的条件，别提存款和消费的数。' },
    ],
  };
}

export function guides(pool: Pool, stack = devStack) {
  const within = onRelease(pool, stack);
  return (name: string): Promise<Guide> => within(async ({ client, run, semantics }) => {
    const campaign = semantics.campaigns.find((c) => c.name === name);
    if (!campaign) throw new Rejected(404, `没有 ${name} 这个活动`);
    const { rows: sold } = await client.query<Sold>('SELECT product_name AS name, min_amount::float8 AS min_amount FROM product WHERE product_name = ANY ($1) ORDER BY product_id', [campaign.sells]);
    return guideOf(campaign, { doc: readFileSync(join(ROOT, docOf(campaign)), 'utf8'), sold, left: (await quotaLeft(client, run)).get(name) }, semantics);
  });
}
