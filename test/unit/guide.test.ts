// 一个活动打之前要知道的，和客户可能会问的。20 个活动的结果都在快照里，改了活动文档或者筛法，看快照就知道哪一条变了。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { forModel } from '../../src/agents/assistant.ts';
import { exitCheck, namesOf } from '../../src/agents/exit-check.ts';
import { ROOT } from '../../src/config.ts';
import { guideOf, notesIn, type Sold } from '../../src/outreach/guide.ts';
import { docOf } from '../../src/quality/docs.ts';
import { PRODUCTS } from '../../src/synth/products.ts';
import { choicesIn, readSemantics } from '../fixtures.ts';

const semantics = readSemantics();
const readDoc = (path: string) => readFileSync(join(ROOT, path), 'utf8');
const soldBy = (sells: string[]) => PRODUCTS.filter((p) => sells.includes(p.name));
const guides = semantics.campaigns.map((campaign) => {
  const doc = readDoc(docOf(campaign));
  const sold: Sold[] = soldBy(campaign.sells).map((p) => ({ name: p.name, min_amount: p.minAmount }));
  return { campaign, doc, guide: guideOf(campaign, { doc, sold, left: campaign.quota ?? undefined }, semantics) };
});
const guideFor = (name: string) => guides.find((g) => g.campaign.name === name)!;

test.each(guides)('$campaign.label', ({ campaign, doc, guide: { before, questions } }) => {
  const { skipped } = notesIn({ path: docOf(campaign), text: doc });
  const notes = doc.split('## 五、注意事项')[1]!.replaceAll('坐席', '客户经理').split(/\n- |(?<=。)/).map((s) => s.trim().replace(/。$/, '')).filter((s) => s !== '');
  const list = (title: string, items: string[]) => [title, ...(items.length === 0 ? ['  （没有）'] : items.map((i) => `  ${i}`))];
  expect([...before, ...skipped].filter((b) => !notes.some((n) => n.includes(b))), '都是文档里的原话').toEqual([]);
  expect(notes.filter((n) => ![...before, ...skipped].some((b) => n.includes(b))), '一句都没有丢').toEqual([]);
  expect(`\n${[
    ...list('打之前', before),
    ...list('注意事项里没有列的', skipped),
    ...list('客户可能会问', questions.map(({ ask, say }) => `${ask} ${say}`)),
  ].join('\n')}\n`).toMatchSnapshot(campaign.name);
});

test('文档缺了一节，报得出是哪份、缺哪一节，答的不是系统出错', () => {
  const { campaign, doc } = guideFor('PensionWeek');
  const without = (title: string) => () => guideOf(campaign, { doc: doc.replace(`## ${title}\n`, ''), sold: [], left: undefined }, semantics);
  for (const title of ['三、活动权益', '五、注意事项']) {
    expect(without(title)).toThrow(expect.objectContaining({ name: 'Rejected', status: 409, message: `campaign_docs/pension_week.md 里没有“${title}”这一节` }));
  }
});

describe('没有事实支撑的不出现', () => {
  const asksOf = (name: string) => guideFor(name).guide.questions.map((q) => q.ask);
  test('利率只有卖存款的活动问；不卖产品的不问哪几款、多少起', () => {
    expect(guides.filter(({ guide }) => guide.questions.some((q) => q.ask.includes('利率'))).map(({ campaign }) => campaign.name).sort())
      .toEqual(['LargeCertificate', 'NewCustomerDeposit', 'PayrollTimeDeposit', 'TimeDepositRenewal']);
    expect(asksOf('SeniorDepositCare')).toEqual(['活动到哪天？', '有什么好处？', '为什么找我？']);
  });
  test('起购金额：活动自己写了的照活动，没有写的照产品目录，几款不一样的分开说', () => {
    const say = (name: string, sold?: Sold[]) => {
      const { campaign, doc, guide } = guideFor(name);
      return (sold ? guideOf(campaign, { doc, sold, left: undefined }, semantics) : guide).questions.find((q) => q.ask === '最少多少起？')?.say;
    };
    expect(say('FundAutoInvest')).toBe('每月定投金额 100 元起。'); // 基金自己是 1,000 元起购，说的是一次买
    expect(say('FundTopUp')).toBe('1,000 元起购。');
    expect(say('TimeDepositRenewal')).toBeUndefined();
    expect(say('FundTopUp', [{ name: '甲', min_amount: 1_000 }, { name: '乙', min_amount: 20_000 }, { name: '丙', min_amount: null }])).toBe('甲 1,000 元起购；乙 2 万元起购。');
  });
  test('名额写还剩几个，用完了的写明，不限的不提', () => {
    const until = (name: string, left: number | undefined) => {
      const { campaign, doc } = guideFor(name);
      return guideOf(campaign, { doc, sold: [], left }, semantics).questions.find((q) => q.ask === '活动到哪天？')!.say;
    };
    expect([until('LargeCertificate', 1_100), until('LargeCertificate', 0), until('PensionWeek', undefined)])
      .toEqual(['1 月 20 日，含当天。名额还剩 1,100 个，用完为止。', '1 月 20 日，含当天。名额用完了。', '1 月 31 日，含当天。']);
  });
});

/**
 * 拿出口检查里管念给客户的话的那几样过一遍：数字、活动名、产品名、禁语、内部的客群名、客户的账户。
 * 必须披露语不能直接查：页面上“必须照念”单独放着，这里不再写一遍，所以补上再查。
 * 利率和为什么找我这两条是说给客户经理听的，照样过。
 */
test('照着说给客户听，过得了出口检查', () => {
  const names = namesOf(semantics, choicesIn(semantics).products);
  for (const { campaign, doc, guide } of guides) {
    const products = soldBy(campaign.sells).map((p) => ({ ...p, kind: semantics.vocabulary.classes.get(p.productClass)! }));
    const facts = [JSON.stringify(doc), forModel({ valid_to: campaign.validTo, products: products.map((p) => ({ name: p.name, class: p.kind.label, min_amount: p.minAmount })) })];
    const disclosures = [...new Set([campaign.mandatoryDisclosure, ...products.map((p) => p.kind.disclosure)])].filter((d) => d !== null).join('');
    for (const { ask, say } of guide.questions) expect(exitCheck(`可以这样说：${say}${disclosures}`, facts, names), `${campaign.label} ${ask}`).toEqual([]);
  }
});
