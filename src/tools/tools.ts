// 助手的工具：六个查询，加上可以提议的动作，见实施计划第 10.1、10.3 节。参数都用 Zod 定义一次。
// 客户号不在任何参数里：它由会话注入，模型和坐席都改不了。
import type { ChatCompletionFunctionTool } from 'openai/resources';
import type { Pool } from 'pg';
import * as z from 'zod';
import type { Action } from '../actions/compile.ts';
import { propose, schemaOf, submissions, submit } from '../actions/submit.ts';
import type { FoundProducts, Needs, Proposal, Recommendations, Results, Submission } from '../api.ts';
import { evidence, isWaived, onRelease, ranking, recommendation, TOP_N, type OnRelease } from '../engine/evaluate.ts';
import { devStack } from '../engine/processes.ts';
import { isInquiry, type RankContext } from '../engine/rank.ts';
import { compare, find } from '../inquiry/fit.ts';
import { buyerOf, fillNeeds, listed, NEEDS, needsOf, NOTHING, shelf } from '../inquiry/products.ts';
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

/** 照三样需要找产品。 */
async function findProducts(context: Context, needs: Needs): Promise<FoundProducts> {
  const { client, session: { customerId }, run } = context;
  return find(await shelf(context, customerId, await contextOf(context, context.session)), await buyerOf(client, customerId), needs, run.asOf);
}

/** 参数里的枚举：活动取自正在运行的发布，产品取自库里，没有信用卡。 */
export type Choices = { campaigns: string[]; products: string[] };
const choicesOf = async ({ client, run, semantics }: OnRelease): Promise<Choices> =>
  ({ campaigns: run.campaigns.map((c) => c.campaign), products: (await listed(client, semantics)).map((p) => p.name) });

function toolsFor({ campaigns, products }: Choices) {
  const campaign = z.enum(campaigns).describe('活动的英文名');
  return {
    find_products: tool({
      description: '照客户的需要，列出能卖给这位客户的存款、理财和基金，期限短的在前。客户的风险等级、测评和年龄由程序去查，不用填。'
        + 'unfit 是没有列进来的和原因（reasons）；campaigns 是这款产品正在做、客户也适合的活动；disclosure 是产品类的必须披露语；'
        + 'relax 是一款都没有时，放宽哪一样会多出哪几款。needs 是这次照哪几样找的，页面上填的也在里面',
      args: z.strictObject({
        amount: NEEDS.amount.optional().describe('多少钱，单位是元，13 万写 130000'),
        available_in: NEEDS.available_in.optional().describe('钱过多久才到手，写成 26d、6m、1y。现在就能动用的不填'),
        needed_in: NEEDS.needed_in.optional().describe('多久以后要用这笔钱，写法同上，半年写 6m。是哪一天由程序算'),
        fluctuation: NEEDS.fluctuation.optional().describe('能接受的波动：none 不能亏；small 小幅；large 较大'),
      }),
      run: async (filled, context): Promise<Results['find_products']> => {
        const { client, session } = context;
        return findProducts(context, await fillNeeds(client, session.id, await needsOf(client, session.id), filled));
      },
    }),

    compare_products: tool({
      description: '两三款产品放在一起比：期限、起购金额、风险等级、哪天到期、必须披露语。照这次谈话里已经填好的需要核对，有 reasons 的是没过的原因，不能卖给这位客户的只有名字和原因',
      args: z.strictObject({ products: z.array(z.enum(products)).min(2).max(3).refine((names) => new Set(names).size === names.length, '写了两次同一款产品').describe('产品名称') }),
      run: async ({ products: names }, context): Promise<Results['compare_products']> => {
        const { client, session: { id, customerId }, run } = context;
        return compare(await shelf(context, customerId, await contextOf(context, context.session)), names, await buyerOf(client, customerId), await needsOf(client, id), run.asOf);
      },
    }),

    recommend: tool({
      description: '能为这位客户推荐哪些活动，按推荐的先后排，带每个条件的实际值、权益和必须披露语（disclosure）。'
        + 'suppressed 是能联系但这次不推的：quota 是活动的名额用完了；appointment_only 是电话次数满了，这次只谈客户约好的 by；'
        + 'exclusive_group 是和 by 同一组，一次只推一个；not_alongside 是不能和 by 在同一通里讲，by 是空的，是说这次在谈产品，不讲它；top_n 是这次推荐的个数满了。'
        + '客户来问时，适合的全给；谢绝营销的客户是空的',
      args: z.strictObject({ top_n: z.int().min(1).max(campaigns.length).optional().describe(`最多推荐几个，不写就是 ${TOP_N} 个。客户来问时不看`) }),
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
        + '或者能联系但被挡掉的原因（suppressed，含义同 recommend）。两样都是空的，说明已经推荐了。客户来问时只看适不适合，谢绝营销的除外',
      args: z.strictObject({ campaign }),
      run: async ({ campaign: name }, context): Promise<Results['why_not']> => {
        const { session, run } = context;
        const standing = await contextOf(context, session);
        const { label, suitable, contactable, conditions } = await evidence(run, session.customerId, name, isWaived(standing, name));
        // 客户来问时能不能联系不要紧，活动照样给。谢绝营销的不给，那时能联系那一层就是原因
        const ignoresContact = isInquiry(standing) && !standing.opted_out;
        const failed = conditions.filter((c) => c.status !== 'met' && !c.waived && !(ignoresContact && c.layer === 'contact'));
        const held = failed.length === 0 ? (await ranking(run, session.customerId, TOP_N, standing)).suppressed.find((s) => s.campaign === name) : undefined;
        return {
          campaign: name, label, suitable, contactable, failed,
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
export function definitionsFor(choices: Choices, actions: Action[]): ChatCompletionFunctionTool[] {
  const define = (name: string, description: string, args: z.ZodType): ChatCompletionFunctionTool =>
    ({ type: 'function', function: { name, description, parameters: z.toJSONSchema(args, { io: 'input' }) as Record<string, unknown> } });
  return [
    ...Object.entries(toolsFor(choices)).map(([name, { description, args }]) => define(name, description, args)),
    ...actions.filter((a) => a.assistant).map((a) => define(a.action, `${a.description}。这是提议，客户经理确认后才写下`, schemaOf(a, choices.campaigns))),
  ];
}

/** 工具和动作，接在一个库和一套进程上。 */
export function toolbox(pool: Pool, stack = devStack) {
  const within = onRelease(pool, stack);
  /** 锁住客户：查到一半有动作改了数据，前后几次查询就对不上，推荐和动作的先后也分不清。 */
  const onCustomer = <T>(session: Session, work: (context: Context) => Promise<T>): Promise<T> => within(async (context) => {
    await context.client.query('SELECT FROM customer WHERE customer_id = $1 FOR SHARE', [session.customerId]);
    return work({ ...context, session });
  });
  return {
    /** 给模型的工具定义，和提示词、出口检查要用的词汇、活动。proposals 是其中哪些是动作。 */
    catalog: () => within(async (context) => {
      const { run, semantics } = context;
      const choices = await choicesOf(context);
      return {
        definitions: definitionsFor(choices, run.actions),
        proposals: run.actions.filter((a) => a.assistant).map((a) => a.action),
        campaigns: run.campaigns.map(({ campaign, label }) => ({ name: campaign, label })), products: choices.products, semantics,
      };
    }),

    /** 用一个查询工具。名字或参数不对时抛 Rejected，说明里有可以写什么。 */
    call: <N extends keyof Results>(session: Session, name: N, args: unknown): Promise<Results[N]> => onCustomer(session, async (context) => {
      const tools = toolsFor(await choicesOf(context));
      if (!Object.hasOwn(tools, name)) throw new Rejected(400, `没有 ${name} 这个工具，可以用 ${Object.keys(tools).join('、')}`);
      const { args: schema, run } = tools[name] as unknown as Tool<unknown, Results[N]>;
      const parsed = schema.safeParse(args);
      if (!parsed.success) throw new Rejected(400, z.prettifyError(parsed.error));
      return run(parsed.data, context);
    }),

    /** 页面上填好需要，找产品。填了的整份换掉这次谈话里的，没有写的就是没有填；needs 是空的，照已经填好的找。 */
    products: (session: Session, needs: Partial<Needs> | null): Promise<FoundProducts> => onCustomer(session, async (context) => {
      const { client } = context;
      return findProducts(context, needs === null ? await needsOf(client, session.id) : await fillNeeds(client, session.id, NOTHING, needs));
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
