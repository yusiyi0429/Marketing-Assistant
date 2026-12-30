// 写出来的口径和活动事实，要和仓库里手写的一字不差。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { ROOT } from '../../src/config.ts';
import { parseRules } from '../../src/rules/load.ts';
import { ruleYaml } from '../../src/rules/write.ts';
import { campaignTurtle } from '../../src/semantic/turtle.ts';
import { readSemantics, readTree } from '../fixtures.ts';

const { campaigns } = readSemantics();
const files = readTree('rules', 'functions');
const rules = parseRules(files);

test.each(rules.campaigns.map((f) => [f.file, f.rule] as const))('%s', (file, rule) => {
  expect(ruleYaml(rule, rules.functions)).toBe(files[file]);
});

describe('Turtle', () => {
  const written = readFileSync(join(ROOT, 'ontology/campaigns.ttl'), 'utf8');
  test.each(campaigns.map((c) => [c.name, c] as const))('%s', (_name, campaign) => {
    expect(written).toContain(`\n${campaignTurtle(campaign)}`);
  });

  test('文字里的引号、反斜杠和换行要转义', () => {
    expect(campaignTurtle({ ...campaigns[0]!, benefit: '送"礼"\\券\r\n两张' })).toContain(':benefit "送\\"礼\\"\\\\券\\r\\n两张"@zh ;');
  });

  test('新活动没有优先级：不替人填，留一行说明', () => {
    const turtle = campaignTurtle({ ...campaigns[0]!, priority: null, exclusiveGroup: null });
    expect(turtle).not.toMatch(/^ *:priority/m);
    expect(turtle).toContain('# 这里缺 :priority');
  });
});
