// 抽取页的接口，挂在 /api/extraction 下。处置和写文件都写明是谁，签入只认人，没有口令。
import { Hono } from 'hono';
import type { Pool } from 'pg';
import * as z from 'zod';
import { REJECT_REASONS, type RejectReason } from '../api.ts';
import { ROOT } from '../config.ts';
import { devStack } from '../engine/processes.ts';
import { reviews } from '../extract/review.ts';
import { squeeze } from '../rules/compile.ts';
import { read } from './body.ts';

const Signed = z.strictObject({ operator_id: z.string() });
/** 写进文件时都占一行，换行在这里就去掉。空白的说明当作没有写。 */
const line = z.string().max(500).transform(squeeze);
const adoption = z.strictObject({ name: line, label: line, comment: line.nullable().transform((text) => text || null), parent: z.string().nullable() });
const disposal = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('adopted'), adoption }),
  z.strictObject({ status: z.literal('merged'), into: z.string() }),
  z.strictObject({ status: z.literal('rejected'), reason: z.enum(Object.keys(REJECT_REASONS) as RejectReason[]) }),
]);
const NewDisposal = z.strictObject({ operator_id: z.string(), disposal: disposal.nullable() });
const NewPreview = z.strictObject({ adoption });
const NewAdoptions = z.strictObject({ operator_id: z.string(), ids: z.array(z.string()).min(1) });
const NewWriting = z.strictObject({ operator_id: z.string(), token: z.string() });

/** root 是写进哪个工作目录，测试时换成临时的。 */
export function extractionRoutes(pool: Pool, stack = devStack, root = ROOT) {
  const page = reviews(pool, stack, root);
  return new Hono()
    .get('/', async (c) => c.json(await page.list()))
    .get('/documents', (c) => c.json(page.documents()))
    .post('/candidates/:id/preview', async (c) => c.json(await page.preview(c.req.param('id'), (await read(c, NewPreview)).adoption)))
    .post('/refresh', async (c) => c.json(await page.refresh((await read(c, Signed)).operator_id)))
    .post('/candidates/:id/disposal', async (c) => {
      const body = await read(c, NewDisposal);
      return c.json(await page.dispose(c.req.param('id'), body.operator_id, body.disposal));
    })
    .post('/adopt', async (c) => {
      const { operator_id: operatorId, ids } = await read(c, NewAdoptions);
      return c.json(await page.adoptAll(ids, operatorId));
    })
    .post('/plan', async (c) => c.json(await page.plan((await read(c, Signed)).operator_id)))
    .post('/write', async (c) => {
      const { operator_id: operatorId, token } = await read(c, NewWriting);
      return c.json(await page.write(operatorId, token));
    });
}
