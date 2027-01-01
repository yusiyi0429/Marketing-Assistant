// 在页面上改定义的接口，挂在 /api/changes 下。存着待写的和候选一起写进文件，在 /api/extraction 下。
import { Hono } from 'hono';
import type { Pool } from 'pg';
import * as z from 'zod';
import { DERIVATION_WORDS, type NewDefinition, type TermFields } from '../api.ts';
import { ROOT } from '../config.ts';
import { devStack } from '../engine/processes.ts';
import { changing } from '../extract/changes.ts';
import { squeeze } from '../rules/compile.ts';
import { read } from './body.ts';

/** 写进文件时都占一行，换行在这里就去掉。 */
const line = z.string().max(500).transform(squeeze);
const blank = line.nullable().transform((text) => text || null);
const limit = z.number().min(-1e12).max(1e12).nullable();
const fields = z.strictObject({
  label: line,
  synonyms: z.array(line).max(50).transform((all) => all.filter((text) => text !== '')),
  comment: blank,
  unit: blank.optional(),
  parent: z.string().nullable().optional(),
  derivation: z.enum(Object.keys(DERIVATION_WORDS) as (keyof typeof DERIVATION_WORDS)[]).optional(),
  limits: z.strictObject({ required: z.boolean(), range: z.strictObject({ min: limit, max: limit }).nullable() }).optional(),
});
const definition = z.union([z.strictObject({ fields }), z.strictObject({ text: z.string().max(20_000) }), z.strictObject({ gate: z.number() })]);
const NewCheck = z.strictObject({ definition });
const NewChange = z.strictObject({ operator_id: z.string(), definition: definition.nullable() });
const NewWrite = z.strictObject({ operator_id: z.string(), definition, token: z.string() });
/** 没有填的项不留 undefined，和有没有这一项分得清。 */
const given = (d: z.infer<typeof definition>): NewDefinition => (!('fields' in d) ? d : { fields: Object.fromEntries(Object.entries(d.fields).filter(([, value]) => value !== undefined)) as TermFields });

export function changeRoutes(pool: Pool, stack = devStack, root = ROOT) {
  const page = changing(pool, stack, root);
  return new Hono()
    .get('/:target', async (c) => c.json(await page.open(c.req.param('target'))))
    .post('/:target/check', async (c) => c.json(await page.check(c.req.param('target'), given((await read(c, NewCheck)).definition))))
    .post('/:target/write', async (c) => {
      const { operator_id: operatorId, definition: next, token } = await read(c, NewWrite);
      return c.json(await page.write(c.req.param('target'), operatorId, given(next), token));
    })
    .post('/:target', async (c) => {
      const { operator_id: operatorId, definition: next } = await read(c, NewChange);
      return c.json(await page.save(c.req.param('target'), operatorId, next && given(next)));
    });
}
