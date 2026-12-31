// 单元测试不起进程，用的是语义层的一份快照。它和本体是否一致，由 test/integration/semantic.test.ts 核对。
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../src/config.ts';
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

/** 几个目录下的全部文件，路径（相对仓库根目录）到全文。 */
export function readTree(...directories: string[]): Record<string, string> {
  const paths = directories.flatMap((directory) => readdirSync(join(ROOT, directory), { recursive: true, encoding: 'utf8' }).map((name) => `${directory}/${name}`));
  return Object.fromEntries(paths.filter((path) => /\.(yaml|md|ttl)$/.test(path)).map((path) => [path, readFileSync(join(ROOT, path), 'utf8')]));
}
