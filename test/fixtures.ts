// 单元测试不起进程，用的是语义层的一份快照。它和本体是否一致，由 test/integration/semantic.test.ts 核对。
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../src/config.ts';
import type { Semantics } from '../src/semantic/semantics.ts';

export const FIXTURE = join(ROOT, 'test/fixtures/semantics.json');

export const toJson = (semantics: Semantics): string =>
  `${JSON.stringify(semantics, (_key, value: unknown) => (value instanceof Map ? { map: [...value] } : value), 1)}\n`;

export const readSemantics = (): Semantics =>
  JSON.parse(readFileSync(FIXTURE, 'utf8'), (_key, value) => (Array.isArray(value?.map) ? new Map(value.map) : value)) as Semantics;

/** 目录下全部文件，路径（相对仓库根目录）到全文。 */
export function readTree(directory: string): Record<string, string> {
  const files = readdirSync(join(ROOT, directory), { recursive: true, encoding: 'utf8' }).filter((name) => /\.(yaml|md)$/.test(name));
  return Object.fromEntries(files.map((name) => [`${directory}/${name}`, readFileSync(join(ROOT, directory, name), 'utf8')]));
}
