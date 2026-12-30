// 工具和 HTTP 接口的返回值，见实施计划第 10 节。服务和坐席页面都从这里引。

/** 一个条件，和这位客户的实际情况。 */
export type Condition = {
  /** 清单里的条件编号。 */
  id: string;
  /** 活动自己的资格，还是从活动类继承来的策略。contact 是只在主动联系时才看的策略。 */
  layer: 'eligibility' | 'policy' | 'contact';
  /** 中文回读。 */
  text: string;
  status: 'met' | 'not_met' | 'no_data';
  /** 展示值，例如“56 周岁”“0 次”。缺数据时为空。 */
  shown: string | null;
  /** 出处。 */
  source: string;
};

/** 适合却没有推的原因：和 by 同一个互斥组，by 排在前面；或者名额满了。 */
export type Held = { reason: 'exclusive_group' | 'top_n'; by: string | null };

export type RecommendedItem = {
  campaign: string;
  label: string;
  rank: number;
  conditions: Condition[];
  benefit: string;
  /** 必须披露语，坐席要原文告知。 */
  disclosure: string | null;
};
export type Recommendations = {
  recommendation_id: number;
  as_of: string;
  release: number;
  items: RecommendedItem[];
  suppressed: ({ campaign: string; label: string } & Held)[];
};

/** 来电客户的资料，给坐席看，不发给模型。和证据一样只有折算后的值，不带出生日期、开户日、到期日和持有记录号。 */
export type Customer = {
  /** 周岁。 */
  age: number;
  /** 开户满几年，不满一年的看天数。 */
  open_years: number;
  open_days: number;
  risk_level: number | null;
  /** 谢绝营销。 */
  opted_out: boolean;
  /** 快到期的在前，再按金额从大到小。amount 的单位是元，信用卡是空的：数据里分不清是额度还是欠款。due_in 是还有几天到期。 */
  holdings: { name: string; amount: number | null; due_in: number | null }[];
  /** 最近半年各月的月日均资产，旧的在前。month 写成 2026-11。 */
  assets: { month: string; average: number }[];
  /** 近 90 天的联系，近的在前。 */
  contacts: { channel: 'phone' | 'sms' | 'app'; days_ago: number }[];
};

export type Explained = { campaign: string; label: string; suitable: boolean; conditions: Condition[] };
/** 适合而且已经推荐了的，failed 和 suppressed 都是空的。 */
export type WhyNot = { campaign: string; label: string; suitable: boolean; failed: Condition[]; suppressed: Held | null };
export type CampaignDetail = {
  campaign: string;
  label: string;
  /** 活动类的中文名。 */
  class: string;
  valid_from: string;
  /** 含当天。 */
  valid_to: string;
  benefit: string;
  disclosure: string | null;
  min_risk_level: number | null;
};

/** 客户的答复，和本体里 outcome 的取值相同。 */
export const OUTCOMES = { accepted: '采纳', declined: '婉拒', callback: '回拨', not_mentioned: '未提及' } as const;
export type Outcome = keyof typeof OUTCOMES;

/** 各查询工具返回什么。 */
export type Results = {
  recommend: Recommendations;
  explain: Explained;
  why_not: WhyNot;
  campaign_detail: CampaignDetail;
};
/** 工具的名字。动作不能和它们重名。 */
export const QUERY_TOOLS: Record<keyof Results, true> = { recommend: true, explain: true, why_not: true, campaign_detail: true };
export type ToolUse = { [N in keyof Results]: { name: N; args: unknown; result: Results[N] } }[keyof Results];

/** 助手提议的动作。坐席确认了，把 action 和 params 原样提交。 */
export type Proposal = {
  action: string;
  /** 动作的中文名。 */
  label: string;
  params: Record<string, string>;
  /** 填了什么，给坐席看。 */
  fields: { label: string; value: string }[];
};
/** 提交了的动作。同一件事提交了几次的，以 action_id 最大的为准。 */
export type Submission = Proposal & { action_id: number };

/** 坐席，签入时选。 */
export type Operator = { id: string; name: string };

/** 用固定话术的原因。 */
export const FIXED_REASONS = {
  nothing_suitable: '没有适合的活动，不用模型写',
  check_failed: '模型写了两稿，都没有通过出口检查',
  model_failed: '模型没有答上来',
  too_many_calls: '模型查了几次，还没有给出回复',
} as const;
export type FixedReason = keyof typeof FIXED_REASONS;

/** 给坐席看的一条回复。 */
export type Reply = {
  /** 会话里的第几条消息。确认提议时带上它。 */
  seq: number;
  text: string;
  /** 模型写的、通过了出口检查的是 null。 */
  fixed: FixedReason | null;
  /** 这一轮查了什么。 */
  tools: ToolUse[];
  /** 这一轮提议的动作，坐席确认了才写。 */
  proposals: Proposal[];
  /** 从收到请求到有了回复。 */
  ms: number;
};

export type Health = {
  services: { postgres: boolean; fuseki: boolean; ontop: boolean };
  release: number | null;
  as_of: string | null;
  /** 正在运行的发布里有没有动作。没有的话，什么都提交不了。 */
  can_submit: boolean;
};

// ---------- 本体平台的页面，见实施计划第 12.5 节 ----------

/** 一份定义写在哪个文件、从第几行起，照录原文。 */
export type Definition = { file: string; line: number; text: string };

/** 谁用到了它，都是名字。函数和客群展开以后再算，所以隔着一层用到的也在里面。 */
export type Usage = { functions: string[]; segments: string[]; policies: string[]; campaigns: string[]; actions: string[] };

type Named = { name: string; label: string; comment: string | null; definition: Definition | null };
type Term = Named & {
  synonyms: string[];
  /** 数据从哪里来，例如“表 holding”“holding.amount”“由到期日换算”。 */
  source: string;
  usage: Usage;
};
export type OntologyClass = Term & {
  /** 直接上级。 */
  parent: string | null;
  /** 有几条。产品类是持有的笔数，活动类是活动的个数。 */
  count: number;
  unit: string;
  /** 客群要满足的条件，别的类是空的。 */
  conditions: string[];
};
export type OntologyProperty = Term & {
  /** 哪个类的。 */
  of: string;
  type: string;
  unit: string | null;
  /** 必填、取值范围。 */
  limits: string[];
  /** 枚举的取值，code 是数据里存的。 */
  values: { code: string; label: string; comment: string | null }[];
  /** 从哪个属性换算来的，没有换算的是空的。 */
  derivedFrom: string | null;
};
export type OntologyRelation = Term & { of: string; to: string; /** 反方向的那一个。 */ inverse: string | null };

/** 口径里引用函数的一处。 */
export type FunctionCall = { kind: 'segment' | 'policy' | 'campaign'; name: string; params: Record<string, number>; /** 那一条的中文回读。 */ text: string };
export type OntologyFunction = Named & {
  params: { name: string; label: string; min: number; max: number }[];
  /** 先填哪一组参数：口径里用得最多的。 */
  initial: Record<string, number>;
  calls: FunctionCall[];
};
export type OntologyPolicy = Named & {
  appliesTo: string;
  /** 管哪一种情况：适合，还是能联系。以前的发布没有分，是空的，两种情况都拦。 */
  layer: 'suitability' | 'contact' | null;
  /** 活动要推得出去，客户都得满足。 */
  conditions: string[];
  campaigns: string[];
};
export type OntologyCampaign = Named & {
  class: string;
  rule: string;
  version: number;
  effective: { from: string; to: string };
  conditions: { layer: Condition['layer']; text: string; source: string; /** 文档里的原句，策略的条件没有。 */ quote: string | null }[];
};
export type OntologyAction = Named & {
  /** 助手能不能提议。 */
  assistant: boolean;
  params: { label: string; optional: boolean; choices: string[] }[];
  /** 不满足时怎么说。 */
  requires: string[];
  writes: { kind: 'update' | 'create'; class: string; set: { property: string; column: string; value: string }[] }[];
  /** 写进去的东西谁在读。 */
  readers: Usage;
};

/** 正在运行的发布里的全部定义。 */
export type Ontology = {
  release: number;
  as_of: string;
  classes: OntologyClass[];
  properties: OntologyProperty[];
  relations: OntologyRelation[];
  functions: OntologyFunction[];
  policies: OntologyPolicy[];
  campaigns: OntologyCampaign[];
  actions: OntologyAction[];
};

/** 一个函数给全部客户各算一遍，或者一种换算给全部记录各算一遍，按值分组。 */
export type Spread = {
  /** 一步一步怎么算。 */
  steps: string[];
  total: number;
  /** 没有值的，不在 bins 里。 */
  missing: number;
  /** 时间窗比库里的记录还长时，说明最早的一条在什么时候。窗再长，数也不会变了。 */
  oldest: string | null;
  bins: { label: string; count: number }[];
  /** 口径里的门槛，画在第几组前面。side 是 count 数的人在线的哪一边；两头都有门槛的画两条，数的是夹在中间的人。 */
  cuts: { before: number; side: 'above' | 'below'; text: string; count: number }[];
};

/** 试算时看过的一条记录。met 是这一格满不满足条件。 */
export type TriedRecord = { counted: boolean; cells: { text: string; met: boolean }[] };
/** 拿一位客户试算：函数和客户身上的换算得一个值，记录身上的换算一条记录一个值，客群得一个是或否。 */
export type Trial =
  | { kind: 'value'; /** 没有值的是空的，例如没有记录可以平均。 */ value: string | null; records: TriedRecord[] }
  | { kind: 'records'; records: TriedRecord[] }
  | { kind: 'member'; isMember: boolean; conditions: (Pick<Condition, 'text' | 'status' | 'shown'> & { records: TriedRecord[] })[] };
