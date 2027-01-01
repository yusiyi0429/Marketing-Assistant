import { describe, expect, test } from 'vitest';
import { compileRules } from '../../src/rules/compile.ts';
import { generate } from '../../src/rules/generate.ts';
import { parseRules } from '../../src/rules/load.ts';
import { MANAGER_IRI } from '../../src/rules/render.ts';
import { readSemantics, readTree } from '../fixtures.ts';

const semantics = readSemantics();
const compiled = compileRules(parseRules(readTree('rules', 'functions')), semantics);
const at = (asOf: string) => generate(compiled, semantics.vocabulary.enumValues, asOf);

test('20 个活动的中文回读', () => {
  const text = at('2026-12-28').campaigns.map((c) => [`${c.rule} ${c.label}`, ...c.conditions.map((k) => `  ${k.id} ${k.text}`)].join('\n')).join('\n');
  expect(text).toMatchSnapshot();
});

describe('养老理财体验周，也就是实施计划第 8.2 节的例子', () => {
  const { files, campaigns } = at('2026-12-28');
  test('规则：适合一条，能联系一条', () => {
    const rules = files['rules.toml']!.split("'''").filter((r) => r.includes('For :PensionWeek . }')).join('');
    expect(rules).toMatchInlineSnapshot(`
      "
      # R-12 第 1 版 养老理财体验周
      PREFIX : <https://example.org/bank-marketing#>
      PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
      INSERT { ?c :suitableFor :PensionWeek . }
      WHERE {
        ?c a :Customer .
        # 年龄不低于 55 周岁
        ?c :birthDate ?birthDate . FILTER(?birthDate <= "1971-12-28"^^xsd:date)
        # 属于临期定存客户（持有 0 至 30 天内到期的定期存款）
        ?c a :NearMaturityTimeDepositCustomer .
        # 风险等级不低于 2 级
        ?c :riskLevel ?riskLevel . FILTER(?riskLevel >= 2)
        # 距测评年数低于 1 年
        ?c :assessmentDate ?assessmentDate . FILTER(?assessmentDate > "2025-12-28"^^xsd:date)
        # 年龄不低于 18 周岁
        ?c :birthDate ?birthDate . FILTER(?birthDate <= "2008-12-28"^^xsd:date)
      }

      # R-12 第 1 版 养老理财体验周，能联系
      PREFIX : <https://example.org/bank-marketing#>
      PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
      INSERT { ?c :contactableFor :PensionWeek . }
      WHERE {
        ?c :suitableFor :PensionWeek .
        # 未谢绝营销
        ?c :marketingOptOut ?marketingOptOut . FILTER(?marketingOptOut = false)
        # 近 90 天内没有对这个活动的采纳或婉拒
        FILTER NOT EXISTS { ?answer1 :answerOf ?c . ?answer1 :answerAbout :PensionWeek . ?answer1 :answer ?answer1_answer . FILTER(?answer1_answer IN ("accepted", "declined")) ?answer1 :answerDate ?answer1_answerDate . FILTER(?answer1_answerDate > "2026-09-29"^^xsd:date) }
        # 年龄不低于 18 周岁
        ?c :birthDate ?birthDate . FILTER(?birthDate <= "2008-12-28"^^xsd:date)
        # 近 30 天内接通的电话触达少于 2 次
        OPTIONAL { SELECT ?c (COUNT(?contact2) AS ?count3) WHERE { ?contact2 :contactOf ?c . ?contact2 :channel ?contact2_channel . FILTER(?contact2_channel = "phone") ?contact2 :connected ?contact2_connected . FILTER(?contact2_connected = true) ?contact2 :contactDate ?contact2_contactDate . FILTER(?contact2_contactDate > "2026-11-28"^^xsd:date) } GROUP BY ?c } FILTER(COALESCE(?count3, 0) < 2)
      }
      "
    `);
  });
  test('证据查询', () => expect(files['PensionWeek.evidence.rq']).toMatchInlineSnapshot(`
    "PREFIX : <https://example.org/bank-marketing#>
    PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
    SELECT ?birthDate ?count2 ?value2 ?riskLevel ?assessmentDate ?marketingOptOut ?count4 ?value4 ?count6 WHERE {
      VALUES ?c { <https://example.org/bank-marketing/customer/{customer_id}> }
      OPTIONAL { ?c :birthDate ?birthDate }
      { SELECT (COUNT(?holding1_maturityDate) AS ?count2) (MIN(?holding1_maturityDate) AS ?value2) WHERE { ?holding1 :heldBy <https://example.org/bank-marketing/customer/{customer_id}> . ?holding1 :ofProduct ?holding1_ofProduct . ?holding1_ofProduct a :TimeDeposit . ?holding1 :maturityDate ?holding1_maturityDate . FILTER(?holding1_maturityDate >= "2026-12-28"^^xsd:date && ?holding1_maturityDate <= "2027-01-27"^^xsd:date) } }
      OPTIONAL { ?c :riskLevel ?riskLevel }
      OPTIONAL { ?c :assessmentDate ?assessmentDate }
      OPTIONAL { ?c :marketingOptOut ?marketingOptOut }
      { SELECT (COUNT(?answer3_answerDate) AS ?count4) (MAX(?answer3_answerDate) AS ?value4) WHERE { ?answer3 :answerOf <https://example.org/bank-marketing/customer/{customer_id}> . ?answer3 :answerAbout :PensionWeek . ?answer3 :answer ?answer3_answer . FILTER(?answer3_answer IN ("accepted", "declined")) ?answer3 :answerDate ?answer3_answerDate . FILTER(?answer3_answerDate > "2026-09-29"^^xsd:date) } }
      { SELECT (COUNT(?contact5) AS ?count6) WHERE { ?contact5 :contactOf <https://example.org/bank-marketing/customer/{customer_id}> . ?contact5 :channel ?contact5_channel . FILTER(?contact5_channel = "phone") ?contact5 :connected ?contact5_connected . FILTER(?contact5_connected = true) ?contact5 :contactDate ?contact5_contactDate . FILTER(?contact5_contactDate > "2026-11-28"^^xsd:date) } }
    }
    "
  `));
  test('清单里的一条', () => expect(campaigns.find((c) => c.campaign === 'PensionWeek')!.conditions[1]).toMatchInlineSnapshot(`
    {
      "id": "R-12.2",
      "judgement": {
        "all": [
          {
            "by": null,
            "column": "count2",
            "label": "持有记录",
            "missing": "fail",
            "nearest": {
              "by": "daysUntil",
              "column": "value2",
              "event": "到期",
            },
            "test": {
              "op": ">=",
              "value": 1,
            },
            "unit": "笔",
          },
        ],
      },
      "layer": "eligibility",
      "quote": "名下定期存款将在 30 天内到期",
      "source": "campaign_docs/pension_week.md 二、目标客群",
      "text": "属于临期定存客户（持有 0 至 30 天内到期的定期存款）",
    }
  `));
});

test('“不属于某客群”在独立查询和名单里展开时带一层去重，规则里只引用客群；直接写的 not_exists 不带', () => {
  const rules = readTree('rules', 'functions');
  const path = 'rules/campaigns/wealth_checkup.yaml';
  const quoted = (condition: string) => `    - {${condition}, quote: "-"}\n`;
  const when = /when:\n  all:\n/;
  const changed = rules[path]!.replace(when, (head) => `${head}${quoted('is_not_a: PayrollCustomer')}${quoted('not_exists: {link: hasTransaction, where: {all: [{path: daysSinceTxn, op: "<", value: 180}]}}')}`);
  const { files } = generate(compileRules(parseRules({ ...rules, [path]: changed }), semantics), semantics.vocabulary.enumValues, '2026-12-28');
  const [negated, plain] = [/FILTER NOT EXISTS \{ SELECT DISTINCT \?c WHERE \{ (.*?)\?transaction1 :transactionOf \?c \. \?transaction1 :kind /, /FILTER NOT EXISTS \{ \?transaction\d :transactionOf \?c \. \?transaction\d :txnDate /];
  for (const [name, among] of [['match', ''], ['suitable', ''], ['list', `?c :managedBy ${MANAGER_IRI} . `]] as const) {
    const query = files[`WealthCheckup.${name}.rq`]!;
    expect(negated.exec(query)?.[1], name).toBe(among);
    expect(query, name).toMatch(plain);
  }
  const rule = files['rules.toml']!.split("'''").find((r) => r.includes(':suitableFor :WealthCheckup . }'))!;
  expect(rule).toContain('FILTER NOT EXISTS { ?c a :PayrollCustomer }');
  expect(rule).not.toContain('SELECT DISTINCT');
});

test('名称里有换行，规则文件的注释还是一行', () => {
  const renamed = { ...compiled, campaigns: compiled.campaigns.map((c) => ({ ...c, campaign: { ...c.campaign, label: '养老\n体验周' } })) };
  expect(generate(renamed, semantics.vocabulary.enumValues, '2026-12-28').files['rules.toml']).toContain('\n# R-12 第 1 版 养老 体验周\nPREFIX');
});

test('不在生效期的活动没有规则，独立查询和证据查询仍然有', () => {
  const { files, campaigns } = at('2027-01-01'); // 高频消费返现到 2026-12-31 为止
  const cashback = campaigns.find((c) => c.campaign === 'FrequentSpenderCashback')!;
  expect(cashback.inEffect).toBe(false);
  expect(files['rules.toml']).not.toContain(':FrequentSpenderCashback');
  expect(files['rules.toml']).toContain(':PensionWeek');
  expect(Object.keys(files)).toEqual(expect.arrayContaining(['FrequentSpenderCashback.match.rq', 'FrequentSpenderCashback.evidence.rq']));
  // 生效期的头一天和最后一天都算
  expect(at('2026-12-31').campaigns.find((c) => c.campaign === 'FrequentSpenderCashback')!.inEffect).toBe(true);
  expect(at('2026-12-01').campaigns.find((c) => c.campaign === 'FrequentSpenderCashback')!.inEffect).toBe(true);
  expect(at('2026-11-30').campaigns.find((c) => c.campaign === 'FrequentSpenderCashback')!.inEffect).toBe(false);
});

describe('主动联系用的几样', () => {
  const { files, campaigns } = at('2026-12-28');
  const find = (name: string) => campaigns.find((c) => c.campaign === name)!;

  test('写了排法的活动多一份查询，一次算一位客户经理名下的', () => {
    expect(Object.keys(files).filter((f) => f.endsWith('.order.rq')).sort()).toEqual(['AffluentWealthInvite.order.rq', 'IdleCashToWealth.order.rq', 'LargeCertificate.order.rq']);
    expect(files['AffluentWealthInvite.order.rq']).toMatchInlineSnapshot(`
      "PREFIX : <https://example.org/bank-marketing#>
      PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
      SELECT ?c (?avg2 AS ?value) WHERE { { SELECT ?c (AVG(?monthlyAsset1_avgAum) AS ?avg2) WHERE { ?c :managedBy <https://example.org/bank-marketing/manager/{manager_id}> . ?monthlyAsset1 :assetOf ?c . ?monthlyAsset1 :month ?monthlyAsset1_month . FILTER(?monthlyAsset1_month <= "2026-11-01"^^xsd:date && ?monthlyAsset1_month >= "2026-09-01"^^xsd:date) ?monthlyAsset1 :avgAum ?monthlyAsset1_avgAum . } GROUP BY ?c } }
      "
    `);
    expect([find('AffluentWealthInvite').order, find('PensionWeek').order]).toEqual([{ label: '近 3 个整月平均资产', unit: '元' }, null]);
  });
  test('名单的查询：工号写进每个子查询，不只在最外面', () => {
    const lists = Object.entries(files).filter(([name]) => name.endsWith('.list.rq'));
    expect(lists).toHaveLength(20);
    expect(files['PlatinumUpgrade.list.rq']!.match(/SELECT/g)!.length).toBeGreaterThan(2);
    for (const [name, query] of lists) {
      const [selects, scoped] = [/SELECT (?:DISTINCT )?\?c /g, /\?c :managedBy <[^>]*manager\/\{manager_id\}> \./g].map((pattern) => query.match(pattern)!.length);
      expect(scoped, name).toBe(selects);
      // 去掉工号，就是能联系的独立查询
      expect(query.replace(/\?c :managedBy <[^>]*> \.\n/, '?c a :Customer .\n').replace(/\?c :managedBy <[^>]*> \. /g, '')).toBe(files[name.replace('.list.', '.match.')]);
    }
  });
  test('清单里有名额、不能同一通讲的活动，两边都写上', () => {
    expect(campaigns.filter((c) => c.quota !== null).map((c) => [c.campaign, c.quota])).toEqual([['AffluentWealthInvite', 600], ['LargeCertificate', 1_200], ['PlatinumUpgrade', 300]]);
    expect(find('SeniorDepositCare').apartFrom).toEqual(['AffluentWealthInvite', 'FundAutoInvest', 'FundTopUp', 'IdleCashToWealth', 'PensionAccountGift', 'PensionWeek', 'WealthCheckup', 'WealthMaturityRenewal']);
    expect(find('PensionWeek').apartFrom).toEqual(['SeniorDepositCare', 'WealthCheckup']);
    expect(find('DormantWakeup').apartFrom).toEqual([]);
  });
  test('只有三条数电话次数的策略，约好了可以放过', () => {
    expect([...new Set(campaigns.flatMap((c) => c.conditions).filter((k) => k.waivedBy).map((k) => k.id))].sort()).toEqual(['CardContactPolicy.1', 'DepositContactPolicy.1', 'WealthContactPolicy.1']);
  });
});
