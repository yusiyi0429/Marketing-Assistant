// 发布页的接口，挂在 /api/releases 下。提交、复核、启用都写明是谁，签入只认人，没有口令。
import { Hono } from 'hono';
import type { Pool } from 'pg';
import * as z from 'zod';
import type { RefusedFiles } from '../api.ts';
import { devStack } from '../engine/processes.ts';
import { releases, type ReleaseOptions } from '../platform/releases.ts';
import { Rejected } from '../rejected.ts';
import { RuleProblems } from '../rules/load.ts';
import { read } from './body.ts';

const Signed = z.strictObject({ operator_id: z.string() });
/** 退回的要写原因，通过的不用。 */
const NewReview = z.discriminatedUnion('verdict', [
  z.strictObject({ operator_id: z.string(), change_id: z.string(), verdict: z.literal('passed') }),
  z.strictObject({ operator_id: z.string(), change_id: z.string(), verdict: z.literal('returned'), reason: z.string().trim().min(1, '退回要写原因').max(500) }),
]);

export function releaseRoutes(pool: Pool, stack = devStack, options: ReleaseOptions = {}) {
  const page = releases(pool, stack, options);
  return new Hono()
    .onError((e, c) => {
      if (e instanceof RuleProblems) return c.json({ error: `文件里有 ${e.problems.length} 处问题，没有存成发布`, problems: e.problems } satisfies RefusedFiles, 409);
      if (e instanceof Rejected) return c.json({ error: e.message }, e.status);
      throw e; // 系统出错的，由外面的应用答
    })
    .get('/', async (c) => c.json(await page.list()))
    .post('/', async (c) => c.json(await page.submit((await read(c, Signed)).operator_id), 201))
    .get('/:id', async (c) => c.json(await page.detail(c.req.param('id'))))
    .post('/:id/reviews', async (c) => {
      const { operator_id: operatorId, change_id: changeId, ...mark } = await read(c, NewReview);
      return c.json(await page.review(c.req.param('id'), operatorId, changeId, { reason: null, ...mark }));
    })
    .post('/:id/pass-rest', async (c) => c.json(await page.passRest(c.req.param('id'), (await read(c, Signed)).operator_id)))
    .post('/:id/activate', async (c) => c.json(await page.activate(c.req.param('id'), (await read(c, Signed)).operator_id)));
}
