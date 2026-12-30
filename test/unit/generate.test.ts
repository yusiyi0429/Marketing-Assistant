import { describe, expect, test } from 'vitest';
import { compileRules } from '../../src/rules/compile.ts';
import { generate } from '../../src/rules/generate.ts';
import { parseRules } from '../../src/rules/load.ts';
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
      }

      # R-12 第 1 版 养老理财体验周，能联系
      PREFIX : <https://example.org/bank-marketing#>
      PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
      INSERT { ?c :contactableFor :PensionWeek . }
      WHERE {
        ?c :suitableFor :PensionWeek .
        # 未谢绝营销
        ?c :marketingOptOut ?marketingOptOut . FILTER(?marketingOptOut = false)
        # 近 30 天内电话触达少于 2 次
        OPTIONAL { SELECT ?c (COUNT(?contact1) AS ?count2) WHERE { ?contact1 :contactOf ?c . ?contact1 :channel ?contact1_channel . FILTER(?contact1_channel = "phone") ?contact1 :contactDate ?contact1_contactDate . FILTER(?contact1_contactDate > "2026-11-28"^^xsd:date) } GROUP BY ?c } FILTER(COALESCE(?count2, 0) < 2)
      }
      "
    `);
  });
  test('证据查询', () => expect(files['PensionWeek.evidence.rq']).toMatchInlineSnapshot(`
    "PREFIX : <https://example.org/bank-marketing#>
    PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
    SELECT ?birthDate ?count2 ?value2 ?riskLevel ?marketingOptOut ?count4 WHERE {
      VALUES ?c { <https://example.org/bank-marketing/customer/{customer_id}> }
      OPTIONAL { ?c :birthDate ?birthDate }
      { SELECT (COUNT(?holding1_maturityDate) AS ?count2) (MIN(?holding1_maturityDate) AS ?value2) WHERE { ?holding1 :heldBy <https://example.org/bank-marketing/customer/{customer_id}> . ?holding1 :ofProduct ?holding1_ofProduct . ?holding1_ofProduct a :TimeDeposit . ?holding1 :maturityDate ?holding1_maturityDate . FILTER(?holding1_maturityDate >= "2026-12-28"^^xsd:date && ?holding1_maturityDate <= "2027-01-27"^^xsd:date) } }
      OPTIONAL { ?c :riskLevel ?riskLevel }
      OPTIONAL { ?c :marketingOptOut ?marketingOptOut }
      { SELECT (COUNT(?contact3) AS ?count4) WHERE { ?contact3 :contactOf <https://example.org/bank-marketing/customer/{customer_id}> . ?contact3 :channel ?contact3_channel . FILTER(?contact3_channel = "phone") ?contact3 :contactDate ?contact3_contactDate . FILTER(?contact3_contactDate > "2026-11-28"^^xsd:date) } }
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
