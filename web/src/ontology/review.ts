// 复核一个发布：哪几处会动到人，同一样东西的并成一行，接下来该做哪一样。见实施计划第 12.5 节的“发布”。
import type { ReleaseChange, ReleaseState } from '../../../src/api.ts';

/** 会动到人的要一处一处看，不动到人的能一起通过。没有算过人数的说不准，也一处一处看。 */
export const split = (changes: ReleaseChange[]): { moving: ReleaseChange[]; quiet: ReleaseChange[] } =>
  ({ moving: changes.filter((c) => c.moves === null || c.moves.length > 0), quiet: changes.filter((c) => c.moves?.length === 0) });

/** 没有算过人数的，不说动不动到人。 */
export function titleOf(id: number, changes: ReleaseChange[]): string {
  const [all, moving] = [changes.length, split(changes).moving.length];
  if (all === 0 || changes.some((c) => c.moves === null)) return `发布 ${id}`;
  return `发布 ${id}，${moving === 0 ? '没有一处会动到人' : moving === all ? (all === 1 ? '改的这 1 处会动到人' : `${all} 处都会动到人`) : moving === 1 ? '只有 1 处会动到人' : `有 ${moving} 处会动到人`}`;
}

/** 一样东西的声明和口径在两个文件里，是两处，并成一行。名称取短的那个，“财富客户的口径”归到“财富客户”；说明先说挪了的门槛，版本排在最后。 */
export type Subject = { subject: string; title: string; sorts: string; note: string; changes: ReleaseChange[] };
export const bySubject = (changes: ReleaseChange[]): Subject[] => [...Map.groupBy(changes, (c) => c.subject)].map(([subject, own]) => ({
  subject, changes: own,
  title: own.map((c) => c.title).reduce((a, b) => (b.length < a.length ? b : a)),
  sorts: [...new Set(own.map((c) => c.sort)), ...(own.length > 1 ? [`${own.length} 处`] : [])].join('，'),
  note: own.find((c) => c.note !== null)?.note ?? (own.find((c) => c.gate !== null) ?? own[0]!).says.toSorted((a, b) => Number(a.startsWith('版本')) - Number(b.startsWith('版本')))[0] ?? '',
}));

/** 接下来该做的那一样，橙色只给它：一处改动的编号，rest 是一起通过，activate 是启用。有退回的就等提交的人改，没有该做的。 */
export function nextOf({ changes, state, isMine, isNewer }: { changes: ReleaseChange[]; state: ReleaseState; /** 自己提交的，不能复核。 */ isMine: boolean; /** 比正在运行的新。 */ isNewer: boolean }): string | null {
  if (state === 'ready') return isNewer ? 'activate' : null;
  if (state === 'running' || isMine || changes.some((c) => c.review?.verdict === 'returned')) return null;
  const { moving, quiet } = split(changes);
  return moving.find((c) => c.review === null)?.id ?? (quiet.some((c) => c.review === null) ? 'rest' : null);
}
