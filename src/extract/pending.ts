// 存着、还没有写进文件的改动：取出来，落到文件上。怎么改出来的见 changes.ts，怎么写见 write.ts。
import type { Client } from 'pg';
import type { PendingChange } from '../api.ts';
import type { Files } from '../engine/release.ts';
import { readTerm, replaced, textOf, type Piece } from './edit-text.ts';
import { BANK, readStatements } from './ontology-text.ts';

export type StoredChange = { id: number; target: string; pieces: Piece[]; by: string; at: Date };

/** 等着写的，先改的在前。 */
export async function storedChanges(client: Client): Promise<StoredChange[]> {
  const { rows } = await client.query<StoredChange>(
    `SELECT c.change_id AS id, c.target, c.pieces, o.name AS by, c.changed_at AS at
     FROM app.change c JOIN app.operator o ON o.operator_id = c.changed_by WHERE c.written_at IS NULL ORDER BY c.change_id`);
  return rows;
}
export async function markWritten(client: Client, targets: string[]): Promise<void> {
  await client.query('UPDATE app.change SET written_at = now() WHERE written_at IS NULL AND target = ANY($1)', [targets]);
}

/** 函数和客群直接改原文，别的填表。 */
export const isSource = (target: string) => /^(functions|rules\/segments)\/\w+\.yaml$/.test(target);

/** 口径文件是哪个客群、哪个函数的。 */
export const nameOf = (files: Files, target: string): string =>
  (!isSource(target) ? target : readStatements(files[BANK]!).find((s) => s.definedIn === target)?.name ?? target.replace(/^.*\/|\.yaml$/g, ''));

/** 这一条叫什么。函数照它的标签，客群照本体里的中文名。 */
export function titleOf(files: Files, target: string): string {
  if (!isSource(target)) return readTerm(files, target)?.label ?? target;
  if (target.startsWith('functions/')) return /^label: *(.+)$/m.exec(files[target] ?? '')?.[1]?.replace(/ *\{\w+\} */g, ' N ').trim() ?? target;
  return `${readStatements(files[BANK]!).find((s) => s.definedIn === target)?.label ?? target}的口径`;
}

const isStale = (files: Files, { pieces }: StoredChange) => pieces.some((p) => textOf(files, p.file, p.name) !== p.was);
export const pendingOf = (change: StoredChange, files: Files): PendingChange =>
  ({ target: change.target, name: nameOf(files, change.target), title: titleOf(files, change.target), by: change.by, at: change.at.toISOString(), stale: isStale(files, change) });

/** 把改动一条一条落到文件上。原文对不上的不动，另外列出来：挪门槛会带上本体里的说明，和改那个客群的说法是同一句，后一条照的还是原来的。 */
export function withChanges(files: Files, changes: StoredChange[]): { files: Files; done: StoredChange[]; stale: StoredChange[] } {
  const done: StoredChange[] = [];
  const stale: StoredChange[] = [];
  for (const change of changes) {
    if (isStale(files, change)) {
      stale.push(change);
    } else {
      files = change.pieces.reduce(replaced, files);
      done.push(change);
    }
  }
  return { files, done, stale };
}

/** 改了会圈到不同的人：函数、客群、类的上级、日期的换算。别的只改说法和数据检查。 */
export function movesPeople(before: Files, { target, pieces }: StoredChange): boolean {
  if (isSource(target)) return true;
  const [was, now] = [readTerm(before, target)!, readTerm(pieces.reduce(replaced, before), target)!];
  return was.parent !== now.parent || was.derivation !== now.derivation;
}
