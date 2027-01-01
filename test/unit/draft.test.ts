// 口径起草：提示词、检查、带报错重试、评审报告。模型是按脚本应答的假实现。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { checkDraft, type ActivityDoc, type Base, type Draft } from '../../src/agents/draft-check.ts';
import { EXAMPLES, systemPrompt } from '../../src/agents/draft-prompt.ts';
import { reviewReport } from '../../src/agents/draft-report.ts';
import { draftRule } from '../../src/agents/draft.ts';
import { PROMPTS_DIR } from '../../src/config.ts';
import type { Preview } from '../../src/engine/preview.ts';
import { scripted } from '../../src/llm/scripted.ts';
import { compileRules } from '../../src/rules/compile.ts';
import { generate } from '../../src/rules/generate.ts';
import { parseRules } from '../../src/rules/load.ts';
import { pensionDraft, readSemantics, readTree, stockedIn } from '../fixtures.ts';

const semantics = readSemantics();
const sources = readTree('rules', 'functions');
const rules = parseRules(sources);
const { campaigns } = generate(compileRules(rules, semantics), semantics.vocabulary.enumValues, '2026-12-28');
const base: Base = { releaseId: 1, asOf: '2026-12-28', semantics, stocked: stockedIn(semantics), rules, campaigns, functions: rules.functions };

const docOf = (name: string): ActivityDoc => ({ path: `campaign_docs/${name}.md`, text: readTree('campaign_docs')[`campaign_docs/${name}.md`]! });
const exampleOf = (name: string) => JSON.parse(readFileSync(join(PROMPTS_DIR, 'draft', `${name}.json`), 'utf8')) as Draft;
const PENSION = docOf('pension_week');
/** 同一份文档换个文件名，就是还没有发布过的新活动。 */
const NEW_DOC = { ...PENSION, path: 'campaign_docs/pension_day.md' };
/** 改过一处的养老理财体验周草稿。 */
function changed(change: (draft: Draft) => void): string {
  const draft = pensionDraft();
  change(draft);
  return JSON.stringify(draft);
}
const GOOD = changed(() => {});

describe('提示词', () => {
  const prompt = systemPrompt(base);

  test('整份提示词和存着的一样：本体里加的东西没有混进来。确实要改的，用 vitest -u 更新，再重跑起草回归', () => expect(prompt).toMatchFileSnapshot('../fixtures/draft-prompt.md'));

  test.each(EXAMPLES)('示例 %s 的输出就是已经发布的口径和活动事实', (name) => {
    // 养老理财体验周的示例把两条合成了一个客群，拆开的那份和发布的逐字相同，客群的定义又正好是这两条
    const draft = name === 'pension_week' ? pensionDraft() : exampleOf(name);
    const { policies, ...facts } = semantics.campaigns.find((c) => c.definedIn === `rules/campaigns/${name}.yaml`)!;
    for (const output of [exampleOf(name), draft]) {
      const { problems, checked } = checkDraft(JSON.stringify(output), docOf(name), base);
      expect(problems).toEqual([]);
      expect(checked!.facts).toEqual(facts);
    }
    expect(checkDraft(JSON.stringify(draft), docOf(name), base).checked!.files[`${name}.yaml`]).toBe(sources[facts.definedIn]!.replace('version: 1', 'version: 2'));
  });

  test('养老理财体验周的示例直接引用临近退休客户，定义和发布的那两条相同', () => {
    expect(exampleOf('pension_week').rule!.when).toEqual({ all: [{ is_a: 'NearRetirementCustomer', quote: expect.any(String) }] });
    const { all } = pensionDraft().rule!.when as { all: { quote?: string }[] };
    expect(rules.segments.find((s) => s.rule.segment === 'NearRetirementCustomer')!.rule.when).toEqual({ all: all.map(({ quote: _, ...condition }) => condition) });
  });

  test('全部填好了；已经发布的口径用到的名字都在里面', () => {
    expect(prompt).not.toMatch(/\{\{|undefined|\[object/);
    // 产品名称只有人能写：模型不知道有哪些产品，名字写错了不报错，数出来总是 0。它遇到了照旧报缺词
    const byHand = ['productName'];
    const used = Object.values(sources).flatMap((text) => [...text.matchAll(/\b(?:path|link|is_a|class): (\w+)/g)].map((m) => m[1]!));
    for (const name of new Set([...used, ...semantics.campaigns.map((c) => c.class)]).difference(new Set(byHand))) expect(prompt).toContain(`- ${name} `);
    for (const name of byHand) expect(prompt).not.toContain(name);
    // 模型不知道有函数：策略和客群里的汇总照展开的写，它写的由程序换成引用
    expect(prompt).toContain('{"count":{"link":"hasContact","where":{"all":[{"path":"channel","op":"=","value":"phone"},{"path":"connected","op":"=","value":true},{"path":"daysSinceContact","op":"<","value":30}]},"op":">=","value":2}}');
    for (const { rule } of rules.functions) expect(prompt).not.toContain(rule.function);
  });

  test('只有名称、一款产品也没有的产品类不列', () => {
    expect(semantics.vocabulary.classes.has('MoneyMarketFund')).toBe(true);
    expect(prompt).toContain('- Fund 基金');
    expect(prompt).not.toContain('MoneyMarketFund');
  });

  test('除了两个示例，别的活动只列名字，答案不在里面', () => {
    const others = semantics.campaigns.filter((c) => !EXAMPLES.some((name) => c.definedIn.endsWith(`/${name}.yaml`)));
    expect(others).toHaveLength(18);
    for (const c of others) {
      expect(prompt.split(c.name)).toHaveLength(2);
      expect(prompt).toContain(`\n- ${c.name} ${c.label}\n`);
      expect(prompt).not.toContain(c.benefit);
    }
  });
});

describe('检查', () => {
  test.each<[string, string, (d: Draft) => void]>([
    ['结构不对', 'rule.when.all[0]  出现未知的键(key): "threshold"', (d) => Object.assign((d.rule!.when as { all: object[] }).all[0]!, { threshold: 1 })],
    ['本体里没有的属性', 'rule.when.all[0].path  本体里没有属性 agee', (d) => Object.assign((d.rule!.when as { all: object[] }).all[0]!, { path: 'agee' })],
    ['引文不是原句', 'rule.when.all[0].quote  campaign_docs/pension_week.md 里找不到这句原文：满 55 岁', (d) => Object.assign((d.rule!.when as { all: object[] }).all[0]!, { quote: '满 55 岁' })],
    ['少了引文', 'rule.when.all[0]  缺 quote：活动口径的每一条都要有文档里的原句', (d) => delete (d.rule!.when as { all: { quote?: string }[] }).all[0]!.quote],
    ['章节不存在', 'rule.section  campaign_docs/pension_week.md 里没有“二、客群”这一节', (d) => { d.rule!.section = '二、客群'; }],
    ['日期颠倒', 'campaign.validTo  开始日期晚于结束日期', (d) => { d.campaign.validTo = '2026-11-30'; }],
    ['活动类不存在', 'campaign.class  没有 Campaign 这个活动类，可以写 ', (d) => { d.campaign.class = 'Campaign'; }],
    ['披露语改了字', 'campaign.mandatoryDisclosure  campaign_docs/pension_week.md 里找不到这句原文：投资有风险。', (d) => { d.campaign.mandatoryDisclosure = '投资有风险。'; }],
    ['有值没有原句', 'campaign.quotes.minRiskLevel  和 campaign.minRiskLevel 要么都写，要么都是 null', (d) => { d.campaign.quotes.minRiskLevel = null; }],
    ['风险等级写了却用不上', 'campaign.minRiskLevel  DepositCampaign 继承到的策略用不到它', (d) => { d.campaign.class = 'DepositCampaign'; }],
    ['风险等级没有这一级', 'campaign.minRiskLevel  9 超出了范围，最小是 1，最大是 5', (d) => { d.campaign.minRiskLevel = 9; }],
    ['理财类没写风险等级', 'campaign.minRiskLevel  活动 PensionWeek 没有写 minRiskLevel', (d) => { d.campaign.minRiskLevel = d.campaign.quotes.minRiskLevel = null; }],
    ['权益是空白', 'campaign.benefit  不能是空白', (d) => { d.campaign.benefit = ' \n'; }],
    ['活动名称不止一行', 'campaign.label  只能写一行', (d) => { d.campaign.label = '养老理财\n体验周'; }],
    ['写不出条件又不说缺什么', 'rule  写不出条件时，要在 missing_terms 里说明缺什么词', (d) => { d.rule = null; }],
  ])('%s', (_, problem, change) => {
    const { problems, checked } = checkDraft(changed(change), PENSION, base);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(problem);
    expect(checked).toBe(null);
  });

  test('发布里的客群、策略指定了别的活动，草稿自己也指定了，都查得到；别的活动缺不缺口径文件不归草稿管', () => {
    const answered = (campaign: string) => `exists: {link: hasAnswer, where: {all: [{path: answerAbout, op: "=", value: ${campaign}}]}}`;
    const written = Object.fromEntries(Object.entries(sources).map(([file, text]) => [file, /segments\/payroll|policies\/wealth_suitability/.test(file) ? text.replace(/^ {4}- /m, (dash) => `${dash}{${answered('LargeCertificate')}}\n${dash}`) : text]));
    const naming = { ...base, rules: parseRules(written) };
    expect(checkDraft(GOOD, PENSION, naming).problems).toEqual([]);

    const asks = (campaign: string) => changed((d) => {
      (d.rule!.when as { all: object[] }).all.push({ exists: { link: 'hasAnswer', where: { all: [{ path: 'answerAbout', op: '=', value: campaign }] } }, quote: '年满 55 周岁' });
    });
    expect(checkDraft(asks('LargeCertificate'), PENSION, base).checked!.manifest.conditions[2]!.text).toBe('有对大额存单专享的最近答复');
    expect(checkDraft(asks('PensionWeek'), PENSION, base).checked!.manifest.conditions[2]!.text).toBe('有对养老理财体验周的最近答复');
    expect(checkDraft(asks('PensionMonth'), PENSION, base).problems).toEqual(['rule.when.all[2].exists.where.all[0].value  本体里没有活动 PensionMonth']);
  });

  test('活动类写错时，口径里的问题也一次报全', () => {
    const { problems } = checkDraft(changed((d) => { d.campaign.class = 'NoSuch'; Object.assign((d.rule!.when as { all: object[] }).all[0]!, { path: 'agee' }); }), PENSION, base);
    expect(problems).toEqual([expect.stringMatching(/^campaign\.class  没有 NoSuch/), 'rule.when.all[0].path  本体里没有属性 agee']);
  });

  test('空白和解析不了的内容', () => {
    expect(checkDraft(' \n ', PENSION, base).problems).toEqual(['返回的内容是空白']);
    expect(checkDraft('{"campaign":', PENSION, base).problems[0]).toMatch(/^不是合法的 json：/);
  });

  test('改版沿用原来的名字、编号和排序，版本加一', () => {
    const { checked } = checkDraft(changed((d) => { d.campaign.name = 'WealthCheckup'; }), PENSION, base);
    expect(checked!.rule).toMatchObject({ rule: 'R-12', campaign: 'PensionWeek', version: 2 });
    expect(checked!.facts).toMatchObject({ priority: 90, exclusiveGroup: 'maturing_deposit' });
  });

  test('新活动排下一个编号，优先级留给人定', () => {
    const { checked } = checkDraft(changed((d) => { d.campaign.name = 'PensionDay'; }), NEW_DOC, base);
    expect(checked!.rule).toMatchObject({ rule: 'R-32', campaign: 'PensionDay', version: 1, source: { doc: NEW_DOC.path } });
    expect(checked!.facts).toMatchObject({ priority: null, exclusiveGroup: null, definedIn: 'rules/campaigns/pension_day.yaml' });
    expect(Object.keys(checked!.files).sort()).toEqual(['PensionDay.evidence.rq', 'PensionDay.list.rq', 'PensionDay.match.rq', 'PensionDay.suitable.rq', 'campaign.ttl', 'pension_day.yaml']);
    for (const taken of ['PensionWeek', 'WealthContactPolicy', 'Customer']) {
      expect(checkDraft(changed((d) => { d.campaign.name = taken; }), NEW_DOC, base).problems).toEqual([`campaign.name  本体里已经有 ${taken} 这个名字，换一个`]);
    }
  });
});

describe('带着报错重试', () => {
  const BAD = changed((d) => { d.campaign.validTo = '2026-11-30'; });
  const TERM = { phrase: '家庭总资产', why: '词汇表里没有', proposed_ttl: ':householdAum a owl:DatatypeProperty .' };
  const run = (...replies: string[]) => {
    const { llm, requests } = scripted(replies);
    return draftRule(llm, 'deepseek-flash', PENSION, base).then((result) => ({ ...result, requests }));
  };

  test('一次通过', async () => {
    const { status, requests } = await run(GOOD);
    expect(status).toBe('ready');
    expect(requests).toMatchObject([{ purpose: 'draft', model: 'deepseek-flash', thinking: true, json: true }]);
    expect(requests[0]!.messages.map((m) => m.role)).toEqual(['system', 'user']);
    expect(requests[0]!.messages[1]!.content).toBe(PENSION.text);
  });

  test('没通过就把上次的输出和报错接在后面再问', async () => {
    const { status, attempts, requests } = await run(BAD, GOOD);
    expect(status).toBe('ready');
    expect(attempts.map((a) => a.problems)).toEqual([['campaign.validTo  开始日期晚于结束日期'], []]);
    expect(requests[1]!.messages.slice(0, 2)).toEqual(requests[0]!.messages);
    expect(requests[1]!.messages.slice(2)).toEqual([
      { role: 'assistant', content: BAD }, { role: 'user', content: expect.stringContaining('\ncampaign.validTo  开始日期晚于结束日期\n') },
    ]);
  });

  test('回的是空白，原样再问一次', async () => {
    const { status, requests } = await run('   ', GOOD);
    expect(status).toBe('ready');
    expect(requests[1]!.messages).toEqual(requests[0]!.messages);
  });

  test('三次都没通过，交给人处理', async () => {
    const { status, attempts } = await run(BAD, BAD, BAD, GOOD);
    expect(status).toBe('needs_human');
    expect(attempts).toHaveLength(3);
  });

  test('有缺词的不算可以评审', async () => {
    expect((await run(changed((d) => { d.missing_terms = [TERM]; }))).status).toBe('missing_terms');
    expect((await run(changed((d) => { d.rule = null; d.missing_terms = [TERM]; }))).status).toBe('missing_terms');
  });

  test('评审报告：最外层是“或”的合成一行，引文跨行的分行加粗', async () => {
    const draft = exampleOf('wealth_checkup');
    Object.assign(draft.campaign, { name: 'SeniorCare', class: 'DepositCampaign', label: '长辈存款关怀', benefit: '到网点办理存取款优先叫号' });
    draft.campaign.quotes.benefit = '到网点办理存取款优先叫号';
    draft.rule!.when = { any: [
      { path: 'age', op: '>=', value: 60, quote: '60 周岁及以上的长辈客户；\n- 风险测评结果为 1 级，只适合存款类产品的客户' },
      { path: 'riskLevel', op: '=', value: 1, quote: '风险测评结果为 1 级' },
    ] };
    const { llm } = scripted([JSON.stringify(draft)]);
    const report = reviewReport(await draftRule(llm, 'm', docOf('senior_deposit_care'), base), base, null, 'build/drafts/senior_deposit_care');
    expect(report).toContain('| 年龄不低于 60 周岁，或风险等级为 1 级 | `{any: [{path: age, op: ">=", value: 60}, {path: riskLevel, op: =, value: 1}]}` |');
    expect(report).toContain('> - **60 周岁及以上的长辈客户**；\n> - **风险测评结果为 1 级，只适合存款类产品的客户**。');
  });

  test('评审报告：列出“打之前”会略去哪几句；没有略去的、没有这一节的也说得出来', async () => {
    const reportOn = async (text: string) => reviewReport(await draftRule(scripted([GOOD]).llm, 'm', { ...PENSION, text }, base), base, null, 'build/drafts/pension_week');
    const notes = async (text: string) => /\n## “打之前”略去的注意事项\n\n([^]*?)\n\n## /.exec(await reportOn(text))![1]!;
    const [body, own] = PENSION.text.split('## 五、注意事项\n') as [string, string];
    expect(await notes(PENSION.text)).toMatch(/\n\n- 两个活动不同时推荐\n- 风险测评过期或没有做过测评的客户，先请客户完成测评\n- 登记过谢绝营销的客户不外呼；近 30 天已经电话联系过 2 次的，本期不再联系$/);
    expect(await notes(`${PENSION.text}- 只介绍给白金卡的客户，坐席不要群发。\n`)).toContain('\n- 只介绍给白金卡的客户，客户经理不要群发');
    expect(await notes(`${body}## 五、注意事项\n\n- 语速放慢。\n`)).toBe('没有略去的，都会列给客户经理。');
    expect(await notes(`${body}${own}`)).toBe('文档里没有“五、注意事项”这一节，补上才存得了发布。');
  });

  test('评审报告：汇总照口径文件里的引用写；没有函数能算的，提醒先加一个', async () => {
    const draft = exampleOf('wealth_checkup');
    const report = async () => reviewReport(await draftRule(scripted([JSON.stringify(draft)]).llm, 'm', docOf('wealth_checkup'), base), base, null, 'build/drafts/wealth_checkup');
    const named = await report();
    expect(named).toContain('| 近 90 天内电话触达为 0 次 | `{function: phone_contacts, with: {days: 90}, op: =, value: 0}` |');
    expect(named).not.toContain('都对不上');

    // 不限电话，就没有现成的函数
    (draft.rule!.when as { all: { count?: { where: { all: object[] } } }[] }).all[1]!.count!.where.all.shift();
    const unnamed = await report();
    expect(unnamed).toContain('\n2. 这条汇总和现有的函数都对不上：`{count: {link: hasContact, where: {all: [{path: daysSinceContact, op: <, value: 90}]}, op: =, value: 0}}`。先看 functions/ 里有没有能用的，没有就加一个；只问有没有的，也可以改写成 not_exists。把 build/drafts/wealth_checkup/wealth_checkup.yaml 里的换掉，不然过不了发布的检查。\n3. ');
    expect(unnamed).toContain('\n4. 执行 `pnpm release:create');
  });

  test('正在运行的发布还没有函数，草稿也照工作目录里的写引用', () => {
    const older = { ...base, rules: { ...rules, functions: [] } };
    const { checked } = checkDraft(JSON.stringify(exampleOf('wealth_checkup')), docOf('wealth_checkup'), older);
    expect(checked!.files['wealth_checkup.yaml']).toContain('- {function: phone_contacts, with: {days: 90}, op: "=", value: 0, quote:');
  });

  test('评审报告：引用过的每一处都加粗，两头是字才会生效；文档自己的加粗不留', async () => {
    const doc = { ...PENSION, text: `${PENSION.text}\n年满 55 周岁就能来，年满\u{a0}55  周岁的家人**也能来**。\n` };
    const report = reviewReport(await draftRule(scripted([GOOD]).llm, 'm', doc, base), base, null, 'build/drafts/pension_week');
    expect(report).toContain('> **年满 55 周岁**就能来，**年满\u{a0}55  周岁**的家人也能来。');
    const bold = [...report.slice(report.indexOf('## 文档全文')).matchAll(/\*\*(.*?)\*\*/g)].map((m) => m[1]!);
    expect(bold.length).toBeGreaterThan(5);
    for (const text of bold) expect(text).toMatch(/^[\p{L}\p{N}](.*[\p{L}\p{N}])?$/u);
  });

  test('评审报告：日期和风险等级在原文里找不到的，写明要核对', async () => {
    const { draft } = checkDraft(changed((d) => { d.campaign.validTo = '2027-01-03'; d.campaign.minRiskLevel = 3; }), PENSION, base);
    const report = reviewReport(await run(JSON.stringify(draft)), base, null, 'build/drafts/pension_week');
    expect(report).toContain('| 2026 年 12 月 1 日至 2027 年 1 月 31 日。（没有找到 2027-01-03，对着原文核对） |');
    expect(report).toContain('| 3 级 | 客户的风险测评结果须在 2 级及以上（这句里没有 3，对着原文核对） |');
  });

  test('评审报告：可以评审的写全，没通过的列出问题、不教人发布', async () => {
    const preview: Preview = {
      total: 1000, hits: 2, change: { version: 1, before: 3, added: 0, removed: 1, addedExamples: [], removedExamples: ['年龄不低于 60 周岁（实际：59 周岁）'] },
      overlaps: [{ campaign: 'TimeDepositRenewal', label: '定期到期续存礼', customers: 4, shared: 2 }],
      samples: [[{ id: 'R-12.1', layer: 'eligibility', text: '年龄不低于 60 周岁', source: '', status: 'met', shown: '62 周岁' }]],
      findings: [{ kind: 'overlap', campaigns: ['PensionWeek', 'TimeDepositRenewal'], customers: 2 }],
    };
    const older = await run(BAD, changed((d) => Object.assign((d.rule!.when as { all: object[] }).all[0]!, { value: 60 })));
    expect(reviewReport(older, base, preview, join(PROMPTS_DIR, '../build/drafts/pension_week'))).toMatchSnapshot();

    const failed = reviewReport(await run(BAD, BAD, BAD), base, null, 'build/drafts/pension_week');
    expect(failed).toContain('**没有通过检查，需人工处理**');
    expect(failed).toContain('- campaign.validTo  开始日期晚于结束日期');
    expect(failed).not.toContain('release:create');

    const missing = reviewReport(await run(changed((d) => { d.missing_terms = [TERM]; })), base, null, 'build/drafts/pension_week');
    expect(missing).toContain('### 家庭总资产\n\n词汇表里没有\n\n```turtle\n:householdAum a owl:DatatypeProperty .\n```');
    expect(missing).toContain('改本体，补上这个词');
    expect(missing).not.toContain('release:create');
  });
});
