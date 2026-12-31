// 发布页：两份文件差在哪几处，每一处说成什么。不起进程，条件的中文用本体的快照编译出来。
import { describe, expect, test } from 'vitest';
import { changesOf, readbacksOf } from '../../src/platform/releases.ts';
import { readSemantics, readTree } from '../fixtures.ts';

const semantics = readSemantics();
const files = readTree('ontology', 'functions', 'rules', 'actions');
const readbacks = (written: typeof files) => readbacksOf(written, semantics, '2026-12-28');
const original = readbacks(files);

function edited(...edits: [file: string, from: string, to: string][]): typeof files {
  const written = { ...files };
  for (const [file, from, to] of edits) {
    expect(written[file]!.split(from).length, `${file} 里应当恰好有一处 ${from}`).toBe(2);
    written[file] = written[file]!.replace(from, () => to);
  }
  return written;
}
/** 只改了本体的，快照对不上改过的本体，条件不用重新编译。 */
const changes = (after: typeof files, compiles = true) => changesOf(files, after, { before: original, after: compiles ? readbacks(after) : null });
const said = (after: typeof files, compiles = true) => changes(after, compiles).map((c) => [c.kind, c.id, c.title, ...c.says]);

const [BANK, CAMPAIGNS, MAPPING, SHAPES] = ['ontology/bank.ttl', 'ontology/campaigns.ttl', 'ontology/mapping.ttl', 'ontology/shapes.ttl'];

test('一样的文件没有改动', () => {
  expect(changes({ ...files })).toEqual([]);
});

describe('本体', () => {
  test('中文名、同义词、说明、单位、上级，各说从什么改成什么', () => {
    expect(said(edited(
      [BANK, 'rdfs:label "信用卡"@zh ;   skos:altLabel "贷记卡"@zh', 'rdfs:label "贷记卡"@zh ;   skos:altLabel "信用卡"@zh , "卡片"@zh'],
      [BANK, '平均不低于 50 万元。', '平均不低于 60 万元。'],
      [BANK, 'rdfs:label "触达记录"@zh ; skos:altLabel "营销触达"@zh ; :unit "次"@zh', 'rdfs:label "触达记录"@zh ; :unit "通"@zh'],
      [BANK, ':LumpSumDeposit     a owl:Class ; rdfs:subClassOf :TimeDeposit', ':LumpSumDeposit     a owl:Class ; rdfs:subClassOf :Product'],
    ), false)).toEqual([
      ['changed', `${BANK}#Contact`, '触达记录', '去掉了同义词“营销触达”', '单位从“次”改成“通”'],
      ['changed', `${BANK}#LumpSumDeposit`, '整存整取', '上级从“定期存款”改成“产品”'],
      ['changed', `${BANK}#CreditCard`, '贷记卡', '中文名从“信用卡”改成“贷记卡”', '去掉了同义词“贷记卡”', '加了同义词“信用卡”', '加了同义词“卡片”'],
      ['changed', `${BANK}#AffluentCustomer`, '财富客户', '说明从“近 3 个整月的月日均资产，平均不低于 50 万元。”改成“近 3 个整月的月日均资产，平均不低于 60 万元。”'],
    ]);
  });

  test('活动的事实用本体里的叫法，数字不加引号', () => {
    expect(said(edited([CAMPAIGNS, ':priority 88 ;\n    :sells "固收增强一年"@zh ;\n    :quota 600 ;', ':priority 88 ;\n    :sells "固收增强一年"@zh , "稳健理财 90 天"@zh ;\n    :quota 800 ;']), false)).toEqual([
      ['changed', `${CAMPAIGNS}#AffluentWealthInvite`, '财富客户专属理财', '加了活动产品“稳健理财 90 天”', '活动名额从 600 改成 800'],
    ]);
  });

  test('新加的把写了的都说一遍，去掉的说去掉了；原文和前后都带着', () => {
    const line = ':PlatinumCard       a owl:Class ; rdfs:subClassOf :CreditCard ; rdfs:label "白金卡"@zh ; skos:altLabel "白金"@zh , "白金信用卡"@zh .';
    const added = edited([BANK, '# ---------- 类：活动和策略 ----------', `${line}\n\n# ---------- 类：活动和策略 ----------`]);
    expect(changes(added, false)).toEqual([{
      id: `${BANK}#PlatinumCard`, file: BANK, title: '白金卡', kind: 'added', before: null, after: line,
      says: ['种类“类”', '上级“信用卡”', '中文名“白金卡”', '同义词“白金”、“白金信用卡”'],
    }]);
    expect(changesOf(added, files, { before: null, after: null })).toEqual([
      { id: `${BANK}#PlatinumCard`, file: BANK, title: '白金卡', kind: 'removed', before: line, after: null, says: ['整条去掉了'] },
    ]);
  });

  test('绑定和约束说改了第几行，行号是新文件里的', () => {
    const lineOf = (file: string, text: string) => files[file]!.split('\n').findIndex((l) => l.includes(text)) + 1;
    expect(said(edited([MAPPING, 'rr:column "birth_date"', 'rr:column "born_on"'], [SHAPES, 'sh:path :riskLevel ;       sh:minInclusive 1 ; sh:maxInclusive 5', 'sh:path :riskLevel ;       sh:minInclusive 1 ; sh:maxInclusive 6']), false)).toEqual([
      ['changed', `${MAPPING}#CustomerMap`, '客户的绑定', `改了第 ${lineOf(MAPPING, 'birth_date')} 行`],
      ['changed', `${SHAPES}#CustomerShape`, '客户的约束', `改了第 ${lineOf(SHAPES, ':riskLevel')} 行`],
    ]);
    expect(said(edited([SHAPES, '    sh:property [ sh:path :openDate ;        sh:minCount 1 ] ;\n', '']), false)).toEqual([
      ['changed', `${SHAPES}#CustomerShape`, '客户的约束', `去掉了原来的第 ${lineOf(SHAPES, ':openDate')} 行`],
    ]);
  });

  test('只改了注释或者排版的也算一处，写明没有别的', () => {
    const only = '只改了注释或者排版';
    // 定义里面的空格、定义外面的注释、空行、两条定义换了先后
    expect(said(edited([BANK, ':Customer     a owl:Class ;', ':Customer a owl:Class ;']), false)).toEqual([['changed', `${BANK}#Customer`, '客户', only]]);
    const comment = edited([MAPPING, '# 除了造数时的几位黄金客户，这张表只由动作写，见 actions/log_feedback.yaml', '# 这张表只由动作写']);
    expect(changes(comment, false)).toEqual([{
      id: `${MAPPING}#注释`, file: MAPPING, title: '注释', kind: 'changed', says: [only],
      before: '# 除了造数时的几位黄金客户，这张表只由动作写，见 actions/log_feedback.yaml', after: '# 这张表只由动作写',
    }]);
    expect(said(edited([BANK, '\n\n# ---------- 注解 ----------', '\n\n\n# ---------- 注解 ----------']), false)).toEqual([['changed', `${BANK}#注释`, '注释', only]]);
    const [sms, appChannel] = [':SmsChannel ', ':AppChannel '].map((name) => files[BANK]!.split('\n').find((l) => l.startsWith(name))!);
    expect(said(edited([BANK, `${sms}\n${appChannel}\n`, `${appChannel}\n${sms}\n`]), false)).toEqual([['changed', `${BANK}#注释`, '注释', only]]);
  });
});

describe('口径、函数、动作', () => {
  test('条件用中文回读，版本、生效期、原句各说各的', () => {
    expect(said(edited(
      ['rules/segments/affluent.yaml', 'value: 500000', 'value: 600000'], ['rules/segments/affluent.yaml', 'version: 1', 'version: 2'],
      ['rules/policies/wealth_campaign.yaml', 'op: ">=", value: 2}', 'op: ">=", value: 3}'],
      ['rules/campaigns/pension_week.yaml', 'to: 2027-01-31', 'to: 2027-01-20'],
    ))).toEqual([
      ['changed', 'rules/campaigns/pension_week.yaml#PensionWeek', '养老理财体验周的口径', '生效期从“2026-12-01 至 2027-01-31”改成“2026-12-01 至 2027-01-20”'],
      ['changed', 'rules/policies/wealth_campaign.yaml#WealthContactPolicy', '理财类频控的口径', '条件从“近 30 天内接通的电话触达少于 2 次”改成“近 30 天内接通的电话触达少于 3 次”'],
      ['changed', 'rules/segments/affluent.yaml#AffluentCustomer', '财富客户的口径', '版本从 1 改成 2',
        '条件从“近 3 个整月的月日均资产平均不低于 500,000 元”改成“近 3 个整月的月日均资产平均不低于 600,000 元”'],
    ]);
  });

  test('多了一条、少了一条条件，说得出是哪一条；只换了原句的，说原句', () => {
    const file = 'rules/policies/card_suitability.yaml';
    expect(said(edited([file, '    - {path: age, op: ">", value: 60}\n', '    - {path: riskLevel, op: "<", value: 2}\n    - {path: marketingOptOut, op: "=", value: true}\n']))[0]!.slice(3)).toEqual([
      '去掉了条件“年龄不高于 60 周岁”', '加了条件“风险等级不低于 2 级”', '加了条件“未谢绝营销”',
    ]);
    const quote = '最近 3 个完整自然月的月日均资产，平均不低于 50 万元';
    expect(said(edited(['rules/campaigns/platinum_upgrade.yaml', quote, '平均不低于 50 万元']))[0]!.slice(3)).toEqual([`原句从“${quote}”改成“平均不低于 50 万元”`]);
  });

  test('函数说参数的范围和算法，动作说不出来的给行号', () => {
    expect(said(edited(
      ['functions/connected_calls.yaml', 'max: 365', 'max: 90'], ['functions/average_assets.yaml', 'avg:', 'max:'],
      ['actions/log_feedback.yaml', 'label: 记反馈', 'label: 记答复'], ['actions/log_feedback.yaml', '  note: {type: note, optional: true}', '  note: {type: note}'],
    ), false).map(([, id, title, ...says]) => [id, title, ...says])).toEqual([
      ['functions/average_assets.yaml#average_assets', '近 {months} 个整月平均资产', '改了第 8 行'],
      ['functions/connected_calls.yaml#connected_calls', '近 {days} 天接通的电话', '参数 days 从“天数，1 至 365”改成“天数，1 至 90”'],
      ['actions/log_feedback.yaml#log_feedback', '记答复', '中文名从“记反馈”改成“记答复”', '改了第 2、11 行'],
    ]);
    const how = said(edited(['functions/average_assets.yaml', 'avg:', 'max:']))[0]!.at(-1)!;
    expect(how).toBe('算法从“月资产记录里，距今整月数在 1 至 6 个月之间，月日均资产平均”改成“月资产记录里，距今整月数在 1 至 6 个月之间，月日均资产最大”');
  });

  test('YAML 里只改了注释的，写明没有别的；整个文件新加、去掉的也算一处', () => {
    expect(said(edited(['rules/policies/wealth_campaign.yaml', '   # 频控', '   # 打扰次数']))[0]!.slice(3)).toEqual(['只改了注释或者排版']);
    const { 'rules/segments/payroll.yaml': _, ...without } = files;
    expect(said(without, false)).toEqual([['removed', 'rules/segments/payroll.yaml#PayrollCustomer', '代发工资客户的口径', '整条去掉了']]);
    expect(changesOf(without, files, { before: null, after: original })).toMatchObject([
      { kind: 'added', id: 'rules/segments/payroll.yaml#PayrollCustomer', says: expect.arrayContaining(['版本 1', '条件“近 60 天内有代发工资入账”']) },
    ]);
  });

  test('改到一半、写法不对的，不报错，说改了第几行', () => {
    expect(said(edited(['rules/segments/affluent.yaml', 'subject: Customer', 'subject: [Customer']), false)[0]!.slice(3)).toEqual(['改了第 3 行']);
  });
});

test('哪个文件、哪一行变了，都至少有一处改动，编号不重复', () => {
  for (const [file, text] of Object.entries(files)) {
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i += 7) {
      const found = changesOf(files, { ...files, [file]: lines.toSpliced(i, 1).join('\n') }, { before: null, after: null });
      expect(found.length, `${file}:${i + 1}`).toBeGreaterThan(0);
      expect(new Set(found.map((c) => c.id)).size).toBe(found.length);
      expect(found.every((c) => c.file === file && c.says.length > 0)).toBe(true);
    }
  }
});
