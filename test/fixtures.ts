// 单元测试不起进程，用的是语义层的一份快照。它和本体是否一致，由 test/integration/semantic.test.ts 核对。
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Draft } from '../src/agents/draft-check.ts';
import { PROMPTS_DIR, ROOT } from '../src/config.ts';
import type { Choices } from '../src/inquiry/products.ts';
import type { Semantics } from '../src/semantic/semantics.ts';
import { PRODUCTS } from '../src/synth/products.ts';

export const FIXTURE = join(ROOT, 'test/fixtures/semantics.json');

export const toJson = (semantics: Semantics): string =>
  `${JSON.stringify(semantics, (_key, value: unknown) => (value instanceof Map ? { map: [...value] } : value), 1)}\n`;

export const readSemantics = (): Semantics =>
  JSON.parse(readFileSync(FIXTURE, 'utf8'), (_key, value) => (Array.isArray(value?.map) ? new Map(value.map) : value)) as Semantics;

/** 数据里有的产品类，连同它们的上级。 */
export const stockedIn = ({ vocabulary: { classes } }: Semantics): Set<string> => new Set(PRODUCTS.flatMap((p) => classes.get(p.productClass)!.ancestors));

/** 工具参数里的枚举：全部活动，和信用卡以外的产品。 */
export const choicesIn = (semantics: Semantics): Choices =>
  ({ campaigns: semantics.campaigns.map((c) => c.name), products: PRODUCTS.filter((p) => p.productClass !== 'CreditCard').map((p) => p.name) });

/** 养老理财体验周的草稿。示例里把两条合成了一个客群，这里照已经发布的口径拆开，好逐条改。 */
export function pensionDraft(): Draft {
  const draft = JSON.parse(readFileSync(join(PROMPTS_DIR, 'draft/pension_week.json'), 'utf8')) as Draft;
  draft.rule!.when = { all: [
    { path: 'age', op: '>=', value: 55, quote: '年满 55 周岁' },
    { is_a: 'NearMaturityTimeDepositCustomer', quote: '名下定期存款将在 30 天内到期' },
  ] };
  return draft;
}

/** 几个目录下的全部文件，路径（相对仓库根目录）到全文。 */
export function readTree(...directories: string[]): Record<string, string> {
  const paths = directories.flatMap((directory) => readdirSync(join(ROOT, directory), { recursive: true, encoding: 'utf8' }).map((name) => `${directory}/${name}`));
  return Object.fromEntries(paths.filter((path) => /\.(yaml|md|ttl)$/.test(path)).map((path) => [path, readFileSync(join(ROOT, path), 'utf8')]));
}
