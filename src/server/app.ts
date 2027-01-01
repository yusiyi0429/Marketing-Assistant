// 客户经理工作台和本体平台用的 HTTP 接口，见实施计划第 10.2 节。签入只认人，没有口令，所以默认只听 127.0.0.1（LISTEN_HOST）。
import { Hono } from 'hono';
import type { Pool } from 'pg';
import * as z from 'zod';
import type { Assistant } from '../agents/assistant.ts';
import type { Health } from '../api.ts';
import { customerOf } from '../customer.ts';
import { devStack, isUp } from '../engine/processes.ts';
import { NEEDS } from '../inquiry/products.ts';
import { guides } from '../outreach/guide.ts';
import { outreach } from '../outreach/lists.ts';
import { platform } from '../platform/platform.ts';
import { Rejected } from '../rejected.ts';
import { findSession, openSession, operators, type Session } from '../session.ts';
import type { Toolbox } from '../tools/tools.ts';
import { read } from './body.ts';
import { changeRoutes } from './changes.ts';
import { extractionRoutes } from './extraction.ts';
import { releaseRoutes } from './releases.ts';

/** kind 是主动联系还是客户来问，从活动的名单来的再写 campaign。 */
const NewSession = z.strictObject({ operator_id: z.string(), customer_id: z.string(), kind: z.enum(['outreach', 'inquiry']), campaign: z.string().optional() });
/** 客户的需要。写了哪怕一样，也是整份换掉；一样都没有写，是照已经填好的再找一遍。 */
const NewNeeds = z.strictObject({ amount: NEEDS.amount.nullish(), available_in: NEEDS.available_in.nullish(), needed_in: NEEDS.needed_in.nullish(), fluctuation: NEEDS.fluctuation.nullish() });
/** 看名单里的一位。客户号放在请求体里，理由同试算。 */
const NewCandidate = z.strictObject({ customer_id: z.string() });
/** 不写 text 是要开场话术，写了是客户经理追问。 */
const NewMessage = z.strictObject({ text: z.string().trim().min(1).max(500).optional() });
/** params 照动作的定义核对。确认助手的提议时才有 reply_seq，是提议它的那条回复。 */
const NewSubmission = z.strictObject({ params: z.record(z.string(), z.unknown()), reply_seq: z.int32().positive().optional() });

/** 拿一位客户试算。客户号放在请求体里，不放在地址里：地址会进日志。 */
const NewTrial = z.strictObject({ customer_id: z.string(), params: z.record(z.string(), z.unknown()).default({}) });

export function createApp(pool: Pool, toolbox: Toolbox, assistant: Assistant, stack = devStack) {
  const pages = platform(pool, stack);
  const { home, list, candidate } = outreach(pool, stack);
  const guide = guides(pool, stack);
  /** 正在切换发布时也马上答，所以不去等那把锁。 */
  async function health(): Promise<Health> {
    const active = await pool.query<{ release_id: number; as_of: string; can_submit: boolean }>(
      `SELECT release_id, as_of, EXISTS (SELECT FROM jsonb_object_keys(files) path WHERE path LIKE 'actions/%') AS can_submit
       FROM app.active_run JOIN app.rule_release USING (release_id)`,
    ).then(({ rows }) => rows[0] ?? null, () => undefined);
    const [fuseki, ontop] = await Promise.all([isUp(stack.fuseki), isUp(stack.ontop)]);
    return {
      services: { postgres: active !== undefined, fuseki, ontop }, release: active?.release_id ?? null, as_of: active?.as_of ?? null,
      can_submit: active?.can_submit ?? false,
    };
  }

  return new Hono<{ Variables: { session: Session } }>()
    .onError((e, c) => {
      if (e instanceof Rejected) return c.json({ error: e.message }, e.status);
      console.error(e);
      return c.json({ error: '系统出错了，稍后再试' }, 500);
    })
    .notFound((c) => c.json({ error: '没有这个接口' }, 404))

    .get('/healthz', async (c) => {
      const state = await health();
      return c.json(state, Object.values(state.services).every(Boolean) && state.release !== null ? 200 : 503);
    })
    .get('/api/operators', async (c) => c.json(await operators(pool)))
    // 主动联系的首页和名单，只读。还没有会话，认的是签入时选的工号
    .get('/api/operators/:operator/home', async (c) => c.json(await home(c.req.param('operator'))))
    .get('/api/operators/:operator/campaigns/:campaign/customers', async (c) => c.json(await list(c.req.param('operator'), c.req.param('campaign'))))
    .post('/api/operators/:operator/campaigns/:campaign/customer', async (c) => {
      const { customer_id: customerId } = await read(c, NewCandidate);
      return c.json(await candidate(c.req.param('operator'), c.req.param('campaign'), customerId));
    })
    // 说的是活动本身，和哪位客户无关
    .get('/api/campaigns/:campaign/guide', async (c) => c.json(await guide(c.req.param('campaign'))))
    .post('/api/sessions', async (c) => {
      const { customer_id: customerId, operator_id: operatorId, ...entry } = await read(c, NewSession);
      const { id } = await openSession(pool, customerId, operatorId, entry, stack);
      return c.json({ session_id: id }, 201);
    })
    .use('/api/sessions/:id/*', async (c, next) => {
      c.set('session', await findSession(pool, c.req.param('id')));
      await next();
    })
    .get('/api/sessions/:id/customer', async (c) => c.json(await customerOf(pool, c.var.session)))
    .get('/api/sessions/:id/recommendations', async (c) => c.json(await toolbox.call(c.var.session, 'recommend', {})))
    .post('/api/sessions/:id/products', async (c) => {
      const needs = await read(c, NewNeeds);
      return c.json(await toolbox.products(c.var.session, Object.keys(needs).length === 0 ? null : needs));
    })
    .post('/api/sessions/:id/messages', async (c) => {
      const { text } = await read(c, NewMessage);
      return c.json(await (text === undefined ? assistant.open(c.var.session) : assistant.ask(c.var.session, text)));
    })
    .post('/api/sessions/:id/actions/:name', async (c) => {
      const { params, reply_seq: replySeq } = await read(c, NewSubmission);
      return c.json({ action_id: await toolbox.submit(c.var.session, c.req.param('name'), params, replySeq) }, 201);
    })

    // 本体平台，只读
    .get('/api/ontology', async (c) => c.json(await pages.ontology()))
    .get('/api/ontology/contactable', async (c) => c.json(await pages.contactable()))
    .get('/api/ontology/operators', async (c) => c.json(await pages.operators()))
    .get('/api/ontology/todo', async (c) => c.json(await pages.todo()))
    .get('/api/ontology/segments/:name/sweep', async (c) => c.json(await pages.sweep(c.req.param('name'))))
    .get('/api/ontology/functions/:name/spread', async (c) => c.json(await pages.functionSpread(c.req.param('name'), c.req.query())))
    .get('/api/ontology/derived/:name/spread', async (c) => c.json(await pages.derivedSpread(c.req.param('name'))))
    .post('/api/ontology/:kind{functions|derived|segments}/:name/trial', async (c) => {
      const { customer_id: customerId, params } = await read(c, NewTrial);
      return c.json(await pages.trial(c.req.param('kind') as Parameters<typeof pages.trial>[0], c.req.param('name'), customerId, params));
    })

    // 抽取页和发布页，要签入
    .route('/api/changes', changeRoutes(pool, stack))
    .route('/api/extraction', extractionRoutes(pool, stack))
    .route('/api/releases', releaseRoutes(pool, stack));
}
