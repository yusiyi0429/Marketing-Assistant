// 坐席页面用的 HTTP 接口，见实施计划第 10.2 节。没有登录，默认只听 127.0.0.1（LISTEN_HOST）。
import { Hono, type Context } from 'hono';
import type { Pool } from 'pg';
import * as z from 'zod';
import type { Assistant } from '../agents/assistant.ts';
import type { Health } from '../api.ts';
import { customerOf } from '../customer.ts';
import { devStack, isUp } from '../engine/processes.ts';
import { Rejected } from '../rejected.ts';
import { findSession, openSession, type Session } from '../session.ts';
import type { Toolbox } from '../tools/tools.ts';

const NewSession = z.strictObject({ customer_id: z.string() });
/** 不写 text 是要开场话术，写了是坐席追问。 */
const NewMessage = z.strictObject({ text: z.string().trim().min(1).max(500).optional() });

async function bodyOf(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new Rejected(400, '请求体不是合法的 JSON');
  }
}
async function read<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await bodyOf(c));
  if (!parsed.success) throw new Rejected(400, z.prettifyError(parsed.error));
  return parsed.data;
}

export function createApp(pool: Pool, toolbox: Toolbox, assistant: Assistant, stack = devStack) {
  /** 正在切换发布时也马上答，所以不去等那把锁。 */
  async function health(): Promise<Health> {
    const active = await pool.query<{ release_id: number; as_of: string }>('SELECT release_id, as_of FROM app.active_run').then(({ rows }) => rows[0] ?? null, () => undefined);
    const [fuseki, ontop] = await Promise.all([isUp(stack.fuseki), isUp(stack.ontop)]);
    return { services: { postgres: active !== undefined, fuseki, ontop }, release: active?.release_id ?? null, as_of: active?.as_of ?? null };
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
    .post('/api/sessions', async (c) => {
      const { customer_id: customerId } = await read(c, NewSession);
      const { id } = await openSession(pool, customerId);
      return c.json({ session_id: id }, 201);
    })
    .use('/api/sessions/:id/*', async (c, next) => {
      c.set('session', await findSession(pool, c.req.param('id')));
      await next();
    })
    .get('/api/sessions/:id/customer', async (c) => c.json(await customerOf(pool, c.var.session)))
    .get('/api/sessions/:id/recommendations', async (c) => c.json(await toolbox.call(c.var.session, 'recommend', {})))
    .post('/api/sessions/:id/messages', async (c) => {
      const { text } = await read(c, NewMessage);
      return c.json(await (text === undefined ? assistant.open(c.var.session) : assistant.ask(c.var.session, text)));
    })
    // 参数和模型用的是同一份定义，由工具自己校验
    .post('/api/sessions/:id/feedback', async (c) => c.json(await toolbox.call(c.var.session, 'log_feedback', await bodyOf(c)), 201));
}
