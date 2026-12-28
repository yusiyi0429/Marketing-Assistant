// 活动文档和活动事实必须说的是同一件事：M2 用文档起草，拿活动事实当参考答案。
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { beforeAll, expect, test } from 'vitest';
import { ROOT } from '../../src/config.ts';
import { loadCampaigns, type Campaign } from '../../src/semantic/campaigns.ts';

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
