// app.candidate 的读写：抽出来的候选，和人怎么处置的。
import type { Client } from 'pg';
import type { CandidateSource, Disposal } from '../api.ts';
import type { CandidateRecord } from './candidate.ts';
import { fingerprintOf, type ExtractedRecord } from './records.ts';

/** disposal 是空的就是待定，by、at 也跟着是空的。 */
export type Stored = {
  id: string; source: CandidateSource; content: CandidateRecord; extracted_at: Date;
  disposal: Disposal | null; by: string | null; at: Date | null; written: boolean;
};

/**
 * 存一次抽取的结果。内容没有变的沿用上次的处置，变了的处置清空，重新问；已经写进文件的不动，只记下又抽到了。
 * 本体里已经有的不存。这次没有抽到的留在库里，再抽到时处置还在。
 */
export async function saveCandidates(client: Client, extracted: ExtractedRecord[]): Promise<void> {
  await client.query('BEGIN');
  try {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [LOCK]);
    const fresh = extracted.filter((e) => !e.isKnown).map(({ record }) => ({ id: record.id, source: record.source, content: record, fingerprint: fingerprintOf(record) }));
    await client.query(
      `INSERT INTO app.candidate AS c (candidate_id, source, content, fingerprint, extracted_at)
       SELECT id, source, content, fingerprint, now() FROM jsonb_to_recordset($1) AS f(id text, source text, content jsonb, fingerprint text)
       ON CONFLICT (candidate_id) DO UPDATE SET content = excluded.content, fingerprint = excluded.fingerprint, extracted_at = excluded.extracted_at,
         disposal = CASE WHEN c.fingerprint = excluded.fingerprint THEN c.disposal END,
         decided_by = CASE WHEN c.fingerprint = excluded.fingerprint THEN c.decided_by END,
         decided_at = CASE WHEN c.fingerprint = excluded.fingerprint THEN c.decided_at END
       WHERE c.written_at IS NULL`, [JSON.stringify(fresh)]);
    await client.query('UPDATE app.candidate SET extracted_at = now() WHERE written_at IS NOT NULL AND candidate_id = ANY($1)', [extracted.map((e) => e.record.id)]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  }
}

/** 入库、处置、写文件，一次只做一件，后来的等着。 */
export const LOCK = 'candidate';

/** 每个来源最近一次抽到的，加上写进了文件的，和采纳、合并了等着写的。 */
export async function storedCandidates(client: Client): Promise<Stored[]> {
  const { rows } = await client.query<Stored>(
    `SELECT c.candidate_id AS id, c.source, c.content, c.extracted_at, c.disposal, o.name AS by, c.decided_at AS at, c.written_at IS NOT NULL AS written
     FROM app.candidate c LEFT JOIN app.operator o ON o.operator_id = c.decided_by
     WHERE c.written_at IS NOT NULL OR c.disposal->>'status' IN ('adopted', 'merged') OR c.extracted_at = (SELECT max(l.extracted_at) FROM app.candidate l WHERE l.source = c.source)
     ORDER BY c.candidate_id`);
  return rows;
}

/** 页面上还有几条没有处置。只算每个来源最近一次抽到的，和上面取的是同一批。 */
export async function undecided(client: Client): Promise<number> {
  const { rows } = await client.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM app.candidate c
     WHERE c.disposal IS NULL AND c.written_at IS NULL AND c.extracted_at = (SELECT max(l.extracted_at) FROM app.candidate l WHERE l.source = c.source)`);
  return rows[0]!.n;
}

export async function decide(client: Client, id: string, disposal: Disposal | null, operatorId: string): Promise<void> {
  await client.query(
    `UPDATE app.candidate SET disposal = $2, decided_by = CASE WHEN $2::jsonb IS NOT NULL THEN $3 END, decided_at = CASE WHEN $2::jsonb IS NOT NULL THEN now() END
     WHERE candidate_id = $1`, [id, disposal && JSON.stringify(disposal), operatorId]);
}
