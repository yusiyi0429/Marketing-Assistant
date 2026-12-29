// 工具和 HTTP 接口的返回值，见实施计划第 10 节。服务和坐席页面都从这里引。

/** 一个条件，和这位客户的实际情况。 */
export type Condition = {
  /** 清单里的条件编号。 */
  id: string;
  /** 活动自己的资格，还是从活动类继承来的策略。 */
  layer: 'eligibility' | 'policy';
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
