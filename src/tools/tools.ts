// 助手的工具：四个查询，加上可以提议的动作，见实施计划第 10.1、10.3 节。参数都用 Zod 定义一次。
// 客户号不在任何参数里：它由会话注入，模型和坐席都改不了。
import type { ChatCompletionFunctionTool } from 'openai/resources';
import type { Pool } from 'pg';
import * as z from 'zod';
import type { Action } from '../actions/compile.ts';
import { propose, schemaOf, submissions, submit } from '../actions/submit.ts';
import type { Proposal, Recommendations, Results, Submission } from '../api.ts';
import { evidence, isWaived, onRelease, ranking, recommendation, TOP_N, type OnRelease } from '../engine/evaluate.ts';
import { devStack } from '../engine/processes.ts';
import type { RankContext } from '../engine/rank.ts';
import { contextOf } from '../outreach/standing.ts';
import { Rejected } from '../rejected.ts';
import type { Session } from '../session.ts';

/** 一次调用里用到的东西都出自同一个发布。 */
type Context = OnRelease & { session: Session };
type Tool<A, R> = { description: string; args: z.ZodType<A>; run: (args: A, context: Context) => Promise<R> };
const tool = <A, R>(t: Tool<A, R>) => t;

type Release = Pick<Context, 'run' | 'semantics'>;
const factsOf = ({ semantics }: Release, name: string) => semantics.campaigns.find((c) => c.name === name)!;
const labelOf = ({ run }: Release, name: string | null) => run.campaigns.find((c) => c.campaign === name)?.label ?? null;

export type Card = Pick<Recommendations, 'items' | 'suppressed'>;
/** 推荐卡片：引擎的推荐，加上权益和必须披露语。每次推荐存的是它，重放时再算一遍的也是它。 */
export async function cardOf(release: Release, customerId: string, topN: number, context: RankContext | null): Promise<Card> {
  const { items, suppressed } = await recommendation(release.run, customerId, topN, context);
  return {
    items: items.map(({ campaign, label, rank, conditions }) => {
      const { benefit, mandatoryDisclosure: disclosure } = factsOf(release, campaign);
      return { campaign, label, rank, conditions, benefit, disclosure };
    }),
    suppressed: suppressed.map((s) => ({ ...s, by: labelOf(release, s.by) })),
  };
}

/** 活动名是枚举，取自正在运行的发布。 */
function toolsFor(campaigns: string[]) {
  const campaign = z.enum(campaigns).describe('活动的英文名');
  return {
    recommend: tool({
      description: '能为这位客户推荐哪些活动，按推荐的先后排，带每个条件的实际值、权益和必须披露语（disclosure）。'
        + 'suppressed 是能联系但这次不推的：quota 是活动的名额用完了；appointment_only 是电话次数满了，这次只谈客户约好的 by；'
        + 'exclusive_group 是和 by 同一组，一次只推一个；not_alongside 是不能和 by 在同一通里讲；top_n 是这次推荐的个数满了',
      args: z.strictObject({ top_n: z.int().min(1).max(campaigns.length).optional().describe(`最多推荐几个，不写就是 ${TOP_N} 个`) }),
      run: async ({ top_n: topN = TOP_N }, context): Promise<Results['recommend']> => {
        const { client, session, run } = context;
        const standing = await contextOf(context, session);
        const { items, suppressed } = await cardOf(context, session.customerId, topN, standing);
        const { rows } = await client.query<Results['recommend']>(
          `INSERT INTO app.recommendation (session_id, customer_id, as_of, release_id, items, suppressed, context, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, clock_timestamp())
           RETURNING recommendation_id, as_of, release_id AS release, items, suppressed`,
          [session.id, session.customerId, run.asOf, run.releaseId, JSON.stringify(items), JSON.stringify(suppressed), standing && JSON.stringify(standing)],
        );
        return rows[0]!;
      },
    }),

    explain: tool({
      description: '某个活动的每个条件，这位客户满不满足，实际值是多少，出处在哪里。layer 是哪一层：contact 只管能不能主动联系，别的管适不适合。'
        + 'suitable 是适合，contactable 是适合而且能主动联系。waived 是客户自己约的，这一条这次放过',
      args: z.strictObject({ campaign }),
      run: async ({ campaign: name }, context): Promise<Results['explain']> =>
        evidence(context.run, context.session.customerId, name, isWaived(await contextOf(context, context.session), name)),
    }),

    why_not: tool({
      description: '某个活动为什么没有推荐给这位客户：没有满足的条件（failed，layer、suitable、contactable 含义同 explain），'
        + '或者能联系但被挡掉的原因（suppressed，含义同 recommend）。两样都是空的，说明已经推荐了',
      args: z.strictObject({ campaign }),
      run: async ({ campaign: name }, context): Promise<Results['why_not']> => {
        const { session, run } = context;
        const standing = await contextOf(context, session);
        const { label, suitable, contactable, conditions } = await evidence(run, session.customerId, name, isWaived(standing, name));
        const held = contactable ? (await ranking(run, session.customerId, TOP_N, standing)).suppressed.find((s) => s.campaign === name) : undefined;
        return {
          campaign: name, label, suitable, contactable, failed: conditions.filter((c) => c.status !== 'met' && !c.waived),
          suppressed: held ? { reason: held.reason, by: labelOf(context, held.by) } : null,
        };
      },
    }),

    campaign_detail: tool({
      description: '活动本身的内容：权益、起止日期、必须披露语（disclosure）、最低风险等级。不看客户适不适合',
      args: z.strictObject({ campaign }),
      run: async ({ campaign: name }, context): Promise<Results['campaign_detail']> => {
        const c = factsOf(context, name);
        return {
          campaign: name, label: c.label, class: context.semantics.vocabulary.classes.get(c.class)!.label, valid_from: c.validFrom, valid_to: c.validTo,
          benefit: c.benefit, disclosure: c.mandatoryDisclosure, min_risk_level: c.minRiskLevel,
        };
      },
    }),
  };
}

/** 给模型的工具定义。动作的从动作定义来，说明里写上它只是提议。 */
export function definitionsFor(campaigns: string[], actions: Action[]): ChatCompletionFunctionTool[] {
  const define = (name: string, description: string, args: z.ZodType): ChatCompletionFunctionTool =>
    ({ type: 'function', function: { name, description, parameters: z.toJSONSchema(args, { io: 'input' }) as Record<string, unknown> } });
  return [
    ...Object.entries(toolsFor(campaigns)).map(([name, { description, args }]) => define(name, description, args)),
    ...actions.filter((a) => a.assistant).map((a) => define(a.action, `${a.description}。这是提议，客户经理确认后才写下`, schemaOf(a, campaigns))),
  ];
}

/** 工具和动作，接在一个库和一套进程上。 */
export function toolbox(pool: Pool, stack = devStack) {
  const within = onRelease(pool, stack);
  return {
    /** 给模型的工具定义，和提示词、出口检查要用的词汇、活动。proposals 是其中哪些是动作。 */
    catalog: () => within(({ run, semantics }) => ({
      definitions: definitionsFor(run.campaigns.map((c) => c.campaign), run.actions),
      proposals: run.actions.filter((a) => a.assistant).map((a) => a.action),
      campaigns: run.campaigns.map(({ campaign, label }) => ({ name: campaign, label })), semantics,
    })),

    /** 用一个查询工具。名字或参数不对时抛 Rejected，说明里有可以写什么。 */
    call: <N extends keyof Results>(session: Session, name: N, args: unknown): Promise<Results[N]> => within(async (context) => {
      // 锁住客户：查到一半有动作改了数据，前后几次查询就对不上，推荐和动作的先后也分不清
      await context.client.query('SELECT FROM customer WHERE customer_id = $1 FOR SHARE', [session.customerId]);
      const tools = toolsFor(context.run.campaigns.map((c) => c.campaign));
      if (!Object.hasOwn(tools, name)) throw new Rejected(400, `没有 ${name} 这个工具，可以用 ${Object.keys(tools).join('、')}`);
      const { args: schema, run } = tools[name] as unknown as Tool<unknown, Results[N]>;
      const parsed = schema.safeParse(args);
      if (!parsed.success) throw new Rejected(400, z.prettifyError(parsed.error));
      return run(parsed.data, { ...context, session });
    }),

    /** 助手提议一个动作：核对参数和条件，什么都不写。 */
    propose: (session: Session, name: string, args: unknown): Promise<Proposal> => within((context) => propose({ ...context, session }, name, args)),

    /** 坐席提交一个动作，返回记录的编号。replySeq 是助手在哪条回复里提议的。 */
    submit: (session: Session, name: string, args: unknown, replySeq: number | null = null): Promise<number> =>
      within((context) => submit({ ...context, session }, name, args, replySeq)),

    /** 这通来电里提交过什么，提议过、还没有确认的有哪些，客户现在是不是谢绝营销。 */
    standing: (session: Session): Promise<{ submitted: Submission[]; optedOut: boolean; waiting: Proposal[] }> => within(async (context) => {
      const { rows } = await context.client.query<{ optedOut: boolean }>('SELECT marketing_opt_out AS "optedOut" FROM customer WHERE customer_id = $1', [session.customerId]);
      const { rows: waiting } = await context.client.query<{ proposal: Proposal }>(
        `SELECT p AS proposal FROM app.message m, jsonb_array_elements(m.proposals) WITH ORDINALITY AS e (p, n)
         WHERE m.session_id = $1 AND NOT EXISTS (SELECT FROM app.action_log l WHERE l.session_id = m.session_id AND l.action = p->>'action' AND l.params = p->'params')
         ORDER BY m.seq, n`, [session.id]);
      return { submitted: await submissions({ ...context, session }), optedOut: rows[0]?.optedOut ?? false, waiting: waiting.map((w) => w.proposal) };
    }),
  };
}
export type Toolbox = ReturnType<typeof toolbox>;
export type Catalog = Awaited<ReturnType<Toolbox['catalog']>>;
