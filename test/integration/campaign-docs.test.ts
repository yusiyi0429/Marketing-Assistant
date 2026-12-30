// 活动文档和活动事实必须说的是同一件事：M2 用文档起草，拿活动事实当参考答案。
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { beforeAll, expect, test } from 'vitest';
import { ROOT } from '../../src/config.ts';
import { loadCampaigns, type Campaign } from '../../src/semantic/campaigns.ts';
import { loadVocabulary } from '../../src/semantic/vocabulary.ts';
import { PRODUCTS } from '../../src/synth/products.ts';

const DOCS = join(ROOT, 'campaign_docs');
let campaigns: Campaign[];
beforeAll(async () => { campaigns = await loadCampaigns(); });

const docName = (c: Campaign) => `${basename(c.definedIn, '.yaml')}.md`;
const chinese = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return `${y} 年 ${m} 月 ${d} 日`;
};

test('每个活动一份文档，没有多余的', () => {
  expect(readdirSync(DOCS).sort()).toEqual(campaigns.map(docName).sort());
});

test('五节齐全；名称、起止日期、权益、必须披露语、最低风险等级都和活动事实一致', () => {
  for (const c of campaigns) {
    const text = readFileSync(join(DOCS, docName(c)), 'utf8');
    expect(text.match(/^## .+$/gm), c.name).toEqual(['## 一、活动时间', '## 二、目标客群', '## 三、活动权益', '## 四、必须披露语', '## 五、注意事项']);
    for (const fact of [c.label, `${chinese(c.validFrom)}至 ${chinese(c.validTo)}`, c.benefit, c.mandatoryDisclosure ?? '没有必须披露语']) {
      expect(text, c.name).toContain(fact);
    }
    if (c.minRiskLevel !== null) expect(text, c.name).toMatch(new RegExp(`${c.minRiskLevel} 级`));
  }
});

test('卖哪几款、名额、同一通不讲哪类活动，文档和活动事实一致', async () => {
  const { classes } = await loadVocabulary();
  for (const c of campaigns) {
    const text = readFileSync(join(DOCS, docName(c)), 'utf8');
    expect(PRODUCTS.map((p) => p.name).filter((name) => text.includes(name)).sort(), c.name).toEqual(c.sells);
    expect(text.match(/名额 ([\d,]+) 个/)?.[1] ?? null, c.name).toBe(c.quota?.toLocaleString('en-US') ?? null);
    const apart = text.match(/([^，。]*)不和本活动放在同一次通话里讲/)?.[1]!.split('、') ?? [];
    expect(apart.sort(), c.name).toEqual(c.notAlongside.map((cls) => classes.get(cls)!.label).sort());
  }
});

test('活动卖的产品，目录里都有，都在售，等级不超过活动的最低风险等级', () => {
  expect(campaigns.filter((c) => c.sells.length > 0)).toHaveLength(12);
  for (const c of campaigns) {
    for (const name of c.sells) {
      const product = PRODUCTS.find((p) => p.name === name);
      expect(product, `${c.name} ${name}`).toMatchObject({ onSale: true });
      expect(product!.riskLevel ?? 0, `${c.name} ${name}`).toBeLessThanOrEqual(c.minRiskLevel ?? 0);
    }
  }
});
