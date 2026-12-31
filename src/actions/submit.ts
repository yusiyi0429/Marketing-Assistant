// 动作的提议和提交，约定见 docs/implementation-plan.md 第 10.3 节。都放在 withRun 的事务里调用。
// 提议只核对，什么都不写。提交是核对、改数据、留痕一起做，有一步不过就都不算。
import { escapeIdentifier, type Client } from 'pg';
import * as z from 'zod';
import type { Needs, Proposal, Submission } from '../api.ts';
import { addDays, addSpan, assertDate, daysBetween } from '../dates.ts';
import type { OnRelease } from '../engine/evaluate.ts';
import type { ActiveRun } from '../engine/release.ts';
import { refusals } from '../inquiry/fit.ts';
import { buyerOf, listed, needsOf, NOTHING, type Choices, type Listed } from '../inquiry/products.ts';
import { Rejected } from '../rejected.ts';
import type { Scalar } from '../rules/schema.ts';
import type { Session } from '../session.ts';
import { KINDS, TIME, type Action, type Effect, type Param, type Requirement, type Value } from './compile.ts';

type Context = OnRelease & { session: Session };
/** 照定义写的时候要用到的。 */
type Writing = { client: Client; session: Pick<Session, 'id' | 'customerId' | 'kind'>; run: Pick<ActiveRun, 'campaigns' | 'asOf'>; products: Pick<Listed, 'id' | 'name'>[]; needs: Needs };
type Row = Record<string, Scalar | null>;

/**
 * 改了哪个对象的哪些属性，从什么改成什么。新增的对象 from 都是空的，指向别的对象的写对方的编号。
 * 本体里的名字给人看。重放推荐时照着表和列倒回去，见 src/audit/past.ts：名字在别的发布里可能改过，表和列不会。
 */
export type Edit = { class: string; table: string; id: string; created: boolean; set: Record<string, { column: string; from: Scalar | null; to: Scalar | null }> };

/** 参数的结构。给模型的工具定义和提交时的核对用同一份，只有页面能填的取值，给模型的里面没有。日期写成 +N 的，到 check 里才算。 */
export function schemaOf({ params }: Action, { campaigns, products }: Choices, forAssistant = false): z.ZodType<Record<string, string | boolean | undefined>> {
  const say = (...parts: (string | null)[]) => parts.filter((p) => p !== null).map((p) => p.replace(/。$/, '')).join('，');
  const text = z.string().trim().max(500);
  const typeOf = (p: Param) => {
    switch (p.type) {
      case 'campaign': return z.enum(campaigns).describe('活动的英文名');
      case 'product': return z.enum(products).describe('产品名称');
      case 'choice': {
        const choices = forAssistant ? p.choices.filter((c) => !p.pageOnly?.includes(c.code)) : p.choices;
        return z.enum(choices.map((c) => c.code)).describe(choices.map((c) => say(`${c.code} ${c.label}`, c.comment)).join('；'));
      }
      case 'text': return (p.optional ? text : text.min(1, `要写${p.label}`)).describe(say(p.label, p.comment));
      case 'date': return z.string().regex(/^(\d{4}-\d{2}-\d{2}|\+\d{1,3})$/, '日期要写成 YYYY-MM-DD，或者 +天数').describe(say(p.label, p.comment, '写成 YYYY-MM-DD。说的是几天后的写 +天数，日期由程序从今天往后数'));
      case 'time': return z.string().regex(TIME, '时间要写成 HH:MM，24 小时制').describe(say(p.label, p.comment, '写成 HH:MM，24 小时制'));
      case 'boolean': return z.boolean().describe(say(p.label, p.comment));
    }
  };
  return z.strictObject(Object.fromEntries(params.map((p) => [p.name, p.optional ? typeOf(p).optional() : typeOf(p)])));
}

/** 填的是哪一天。写成 +N 的是基准日往后 N 天，记下来的都是算好的日期。 */
function dayOf({ label }: Param, given: string, asOf: string): string {
  if (given.startsWith('+')) return addDays(asOf, Number(given));
  try {
    assertDate(given);
  } catch {
    throw new Rejected(400, `${label}不对，没有 ${given} 这一天`);
  }
  if (given < asOf) throw new Rejected(400, `${label}不能早于今天，今天是 ${asOf}`);
  return given;
}

/** 填了什么，写成给人看的样子：活动和取值都换成中文名，没有填的不列。 */
const fieldsOf = (action: Action, params: Proposal['params'], { campaigns }: ActiveRun): Proposal['fields'] =>
  action.params.filter((p) => params[p.name] !== undefined).map((p) => {
    const given = params[p.name]!;
    if (typeof given === 'boolean') return { label: p.label, value: given ? '是' : '否' };
    const known = p.type === 'campaign' ? campaigns.find((c) => c.campaign === given)?.label
      : p.type === 'choice' ? [...p.choices, ...p.retired ?? []].find((c) => c.code === given)?.label : undefined;
    return { label: p.label, value: known ?? given };
  });

function find({ actions }: ActiveRun, name: string): Action {
  if (actions.length === 0) throw new Rejected(404, '正在运行的发布里没有动作，先存一个新的发布');
  const action = actions.find((a) => a.action === name);
  if (!action) throw new Rejected(404, `没有 ${name} 这个动作，可以用 ${actions.map((a) => a.action).join('、')}`);
  return action;
}

/** 客户现在的样子：每个条件满不满足，要改的几列原来是什么。要写的时候锁住这一行，同时来的另一次提交等这一次做完再看。 */
async function look(client: Client, { requires, on, effects }: Action, customerId: string, lock: boolean) {
  const expected = requires.flatMap((r) => ('column' in r ? [r] : []));
  const changing = effects.filter((e) => e.kind === 'update').flatMap((e) => e.set.map((s) => s.column));
  const { rows: [row] } = await client.query<Row>(
    `SELECT ${[
      ...expected.map((r, i) => `${escapeIdentifier(r.column)} IS NOT DISTINCT FROM $${i + 2} AS met${i}`),
      ...changing.map((column, i) => `${escapeIdentifier(column)} AS before${i}`),
    ].join(', ')} FROM ${escapeIdentifier(on.table)} WHERE ${escapeIdentifier(on.key)} = $1${lock ? ' FOR UPDATE' : ''}`,
    [customerId, ...expected.map((r) => r.value)],
  );
  return row && { met: new Map<Requirement, unknown>(expected.map((r, i) => [r, row[`met${i}`]])), before: new Map(changing.map((column, i) => [column, row[`before${i}`]!])) };
}

/** 核对参数和提交条件。submitting 是客户经理在提交；助手提议的不锁住客户，只有页面能填的取值也不收。 */
async function check({ client, session, run, semantics }: Context, action: Action, args: unknown, submitting: boolean) {
  if (action.kind && session.kind !== action.kind) throw new Rejected(409, `“${action.label}”只在${KINDS[action.kind]}时用`);
  const products = await listed(client, semantics);
  const choices = { campaigns: run.campaigns.map((c) => c.campaign), products: products.map((p) => p.name) };
  const parsed = schemaOf(action, choices, !submitting).safeParse(args);
  if (!parsed.success) throw new Rejected(400, z.prettifyError(parsed.error));
  const params = Object.fromEntries(Object.entries(parsed.data).filter(([, given]) => given !== undefined && given !== '')) as Proposal['params']; // 空的当作没有填
  for (const p of action.params) if (p.type === 'date' && params[p.name] !== undefined) params[p.name] = dayOf(p, params[p.name] as string, run.asOf);

  const customer = await look(client, action, session.customerId, submitting);
  if (!customer) throw new Rejected(404, '业务数据里已经没有这位客户了');
  /** 这一条为什么不满足，满足的是空的。下面两种另起一条查询：look 等到锁时，看到的别的表还是等之前的。 */
  const failureOf = async (r: Requirement): Promise<string | null> => {
    if ('column' in r) return customer.met.get(r) ? null : r.message;
    if ('oncePerCall' in r) return (await client.query('SELECT FROM app.action_log WHERE session_id = $1 AND action = $2 LIMIT 1', [session.id, action.action])).rowCount === 0 ? null : r.message;
    const product = products.find((p) => p.name === params[r.canBuy]);
    if (!product || Object.entries(r.when).some(([name, code]) => params[name] !== code)) return null;
    const reasons = refusals(product, await buyerOf(client, session.customerId), run.asOf);
    return reasons.length === 0 ? null : `${r.message}：${reasons.map(({ text }) => text).join('；')}`;
  };
  for (const r of action.requires) {
    const failure = await failureOf(r);
    if (failure !== null) throw new Rejected(409, failure);
  }
  return { params, before: customer.before, products };
}

/** 看看能不能提交，给客户经理看填了什么。 */
export async function propose(context: Context, name: string, args: unknown): Promise<Proposal> {
  const action = find(context.run, name);
  const { params } = await check(context, action, args, false);
  return { action: name, label: action.label, params, fields: fieldsOf(action, params, context.run) };
}

/** 要写进一列的是什么。 */
function resolve(value: Value, params: Proposal['params'], { session, run, products, needs }: Writing): Scalar | null {
  if ('literal' in value) return value.literal;
  if ('from' in value) {
    return {
      customer: session.customerId, call: session.id, today: run.asOf, kind: session.kind,
      'needs.amount': needs.amount, 'needs.fluctuation': needs.fluctuation,
      'needs.needed_in': needs.needed_in === null ? null : daysBetween(run.asOf, addSpan(run.asOf, needs.needed_in)), // 半年是几天，照谈话那天算
    }[value.from];
  }
  const given = params[value.param] ?? null;
  if (given === null || value.part === undefined) return given;
  return value.part === 'id' ? products.find((p) => p.name === given)!.id : run.campaigns.find((c) => c.campaign === given)![value.part];
}

/** 这次要写哪几条：when 的参数没有填的不写。 */
const effectsFor = ({ effects }: Action, params: Proposal['params']) => effects.filter((e) => e.when === undefined || params[e.when] !== undefined);

async function carryOut(context: Writing, { kind, table, key, class: cls, set }: Effect, params: Proposal['params'], before: Map<string, Scalar | null>): Promise<Edit> {
  const { client, session } = context;
  const created = kind === 'create';
  const values = set.map((s) => resolve(s.value, params, context));
  const columns = set.map((s) => escapeIdentifier(s.column));
  const [into, id] = [escapeIdentifier(table), escapeIdentifier(key)];
  const { rows } = created
    ? await client.query<{ id: string }>(`INSERT INTO ${into} (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING ${id}::text AS id`, values)
    : await client.query<{ id: string }>(
      `UPDATE ${into} SET ${columns.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE ${id} = $1 RETURNING ${id}::text AS id`, [session.customerId, ...values]);
  return {
    class: cls, table, id: rows[0]!.id, created,
    set: Object.fromEntries(set.map((s, i) => [s.property, { column: s.column, from: created ? null : before.get(s.column)!, to: values[i]! }])),
  };
}

/**
 * 每个动作拿一位客户照着写一遍，再全部撤销，返回数据库不接受的。存发布之前用。
 * 列的类型、能不能空、有没有自动编号，本体里都没有写，只有数据库知道。可以不填的参数和需要，填和不填各试一次，写着 when 的也就试到了。
 */
export async function rehearse(client: Client, actions: Action[], run: Writing['run']): Promise<{ action: string; message: string }[]> {
  const { rows: products } = await client.query<Writing['products'][number]>('SELECT product_id AS id, product_name AS name FROM product ORDER BY product_id LIMIT 1');
  const sample = (p: Param): string | boolean => {
    switch (p.type) {
      case 'campaign': return run.campaigns[0]!.campaign;
      case 'product': return products[0]!.name;
      case 'choice': return p.choices[0]!.code;
      case 'date': return run.asOf;
      case 'time': return '09:00';
      case 'boolean': return true;
      case 'text': return p.label;
    }
  };
  const refused: { action: string; message: string }[] = [];
  await client.query('BEGIN');
  try {
    const { rows: [session] } = await client.query<Writing['session']>(`SELECT gen_random_uuid() AS id, customer_id AS "customerId", 'inquiry' AS kind FROM customer LIMIT 1`);
    await client.query('SAVEPOINT untouched');
    for (const action of actions) {
      try {
        const filled: Needs = { amount: 1, available_in: null, needed_in: '1d', fluctuation: 'small' };
        for (const [params, needs] of [[action.params, filled], [action.params.filter((p) => !p.optional), NOTHING]] as const) {
          const { before } = (await look(client, action, session!.customerId, true))!;
          const given = Object.fromEntries(params.map((p) => [p.name, sample(p)]));
          for (const effect of effectsFor(action, given)) await carryOut({ client, session: session!, run, products, needs }, effect, given, before);
        }
      } catch (e) {
        refused.push({ action: action.action, message: (e as Error).message });
      }
      await client.query('ROLLBACK TO SAVEPOINT untouched');
    }
  } finally {
    await client.query('ROLLBACK');
  }
  return refused;
}

/** 提交一个动作，返回记录的编号。replySeq 是助手在哪条回复里提议的，客户经理自己点的是空的。 */
export async function submit(context: Context, name: string, args: unknown, replySeq: number | null): Promise<number> {
  const { client, session, run } = context;
  const action = find(run, name);
  if (session.operatorId === null) throw new Rejected(403, '这次谈话没有记是哪位客户经理，不能提交。签入以后重新开始');
  const { params, before, products } = await check(context, action, args, true);
  if (replySeq !== null) {
    const { rowCount } = await client.query(
      `SELECT FROM app.message, jsonb_array_elements(proposals) p
       WHERE session_id = $1 AND seq = $2 AND p->>'action' = $3 AND p->'params' = $4::jsonb`, [session.id, replySeq, name, JSON.stringify(params)]);
    if (rowCount === 0) throw new Rejected(409, '助手没有在这条回复里这样提议过');
  }
  const writing = { ...context, products, needs: await needsOf(client, session.id) };
  const edits: Edit[] = [];
  for (const effect of effectsFor(action, params)) edits.push(await carryOut(writing, effect, params, before));
  const { rows } = await client.query<{ action_id: number }>(
    `INSERT INTO app.action_log (session_id, action, params, edits, release_id, as_of, reply_seq) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING action_id`,
    [session.id, name, JSON.stringify(params), JSON.stringify(edits), run.releaseId, run.asOf, replySeq],
  );
  return rows[0]!.action_id;
}

/** 一次提交做了什么、填了什么，写成人看的。换过发布、定义已经不在了的，照记录里的原样写。 */
export function described({ action: name, params }: Pick<Submission, 'action' | 'params'>, run: ActiveRun): Pick<Submission, 'label' | 'fields'> {
  const action = run.actions.find((a) => a.action === name);
  return { label: action?.label ?? name, fields: action ? fieldsOf(action, params, run) : Object.entries(params).map(([label, value]) => ({ label, value: String(value) })) };
}

/** 这次谈话里提交过的，先提交的在前。 */
export async function submissions({ client, session, run }: Context): Promise<Submission[]> {
  const { rows } = await client.query<Pick<Submission, 'action_id' | 'action' | 'params'>>(
    'SELECT action_id, action, params FROM app.action_log WHERE session_id = $1 ORDER BY action_id', [session.id]);
  return rows.map((r) => ({ ...r, ...described(r, run) }));
}
