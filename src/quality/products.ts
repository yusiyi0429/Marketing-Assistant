// 口径引用的产品类，数据里得有。没有的话不报错，圈的人却不对：“没有持有”永远成立，“持有”一个人也圈不到。
import { escapeIdentifier, type Client } from 'pg';
import { parse } from 'yaml';
import type { Files } from '../engine/release.ts';
import type { Problem, RuleSet } from '../rules/load.ts';
import type { Path } from '../rules/schema.ts';
import type { Semantics } from '../semantic/semantics.ts';

/** 限定对象属于哪个类的每一处，例如 {path: ofProduct, is_a: TimeDeposit}。没有 path 的是客群。 */
function* classesIn(part: unknown, path: Path = []): Generator<{ path: Path; name: string }> {
  if (typeof part !== 'object' || part === null) return;
  if ('path' in part && 'is_a' in part) yield { path: [...path, 'is_a'], name: String(part.is_a) };
  for (const [key, inner] of Array.isArray(part) ? part.entries() : Object.entries(part)) yield* classesIn(inner, [...path, key]);
}

/** 数据里有的产品类，连同它们的上级。只有名称、一款产品也没有的不在里面。 */
export async function stockedClasses(client: Client, { vocabulary: { classes } }: Pick<Semantics, 'vocabulary'>): Promise<Set<string>> {
  const { rows } = await client.query<{ name: string }>('SELECT DISTINCT product_class AS name FROM product');
  return new Set(rows.flatMap((r) => classes.get(r.name)!.ancestors));
}

/** 类名取自数据列的（现在只有 product.product_class），这一列里它自己和下级一个都没有，就是一处问题。口径要先编译通过。 */
export async function absentClasses(client: Client, rules: RuleSet, files: Files, { bindings, vocabulary: { classes } }: Pick<Semantics, 'bindings' | 'vocabulary'>): Promise<Problem[]> {
  const problems: Problem[] = [];
  for (const { class: root, table, classColumn } of bindings) {
    if (classColumn === null) continue;
    const { rows } = await client.query<{ name: string }>(`SELECT DISTINCT ${escapeIdentifier(classColumn)}::text AS name FROM ${escapeIdentifier(table)}`);
    const present = new Set(rows.map((r) => r.name));
    for (const { file, locate } of [...rules.functions, ...rules.segments, ...rules.policies, ...rules.campaigns]) {
      // 看文件里原来写的，不看展开以后的：函数里的只在函数那里报一次
      for (const { path, name } of classesIn(parse(files[file]!))) {
        const { label, ancestors, descendants } = classes.get(name)!;
        if (!ancestors.includes(root) || descendants.some((d) => present.has(d))) continue;
        problems.push({ file, ...locate(path), message: `${table}.${classColumn} 里没有${label}（${name}），也没有它的下级。写“没有持有”会永远成立，写“持有”一个人也圈不到` });
      }
    }
  }
  return problems;
}
