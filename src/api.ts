// 工具和 HTTP 接口的返回值，见实施计划第 10 节。服务和客户经理工作台都从这里引。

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
  /** 没有满足，但是客户自己约的，这次放过。 */
  waived?: true;
};

/**
 * 能联系却没有推的原因，客户来问时是适合却没有给的原因，那时只有 quota 和 not_alongside 两种：
 * quota 活动的名额用完了；appointment_only 电话次数满了，只谈约好的 by，约的时候没有选活动的 by 是空的；
 * exclusive_group 和 by 同一个互斥组，by 排在前面；not_alongside 和 by 不能在同一通里讲，by 是空的是说这次在谈产品，不讲它；top_n 这次推荐的个数满了。
 */
export type Held = { reason: 'quota' | 'appointment_only' | 'exclusive_group' | 'not_alongside' | 'top_n'; by: string | null };

export type RecommendedItem = {
  campaign: string;
  label: string;
  rank: number;
  conditions: Condition[];
  benefit: string;
  /** 必须披露语，客户经理要原文告知。 */
  disclosure: string | null;
};
export type Recommendations = {
  recommendation_id: number;
  as_of: string;
  release: number;
  items: RecommendedItem[];
  suppressed: ({ campaign: string; label: string } & Held)[];
};

/** 这位客户的资料，给客户经理看，不发给模型。和证据一样只有折算后的值，不带出生日期、开户日、到期日和持有记录号。约定的日子照原样给。 */
export type Customer = {
  /** 周岁。 */
  age: number;
  /** 开户满几年，不满一年的看天数。 */
  open_years: number;
  open_days: number;
  risk_level: number | null;
  /** 风险测评过了几天，没有测评过的是空的。 */
  assessed_days_ago: number | null;
  /** 测评满 12 个月了，要重做。没有测评过的是 false。 */
  assessment_expired: boolean;
  /** 谢绝营销。 */
  opted_out: boolean;
  /** 快到期的在前，再按金额从大到小。amount 的单位是元，信用卡是空的：数据里分不清是额度还是欠款。due_in 是还有几天到期。 */
  holdings: { name: string; amount: number | null; due_in: number | null }[];
  /** 最近半年各月的月日均资产，旧的在前。month 写成 2026-11。 */
  assets: { month: string; average: number }[];
  /** 近 90 天的联系，近的在前。connected 是接通没有，电话才有没接通的。 */
  contacts: { channel: 'phone' | 'sms' | 'app'; connected: boolean; days_ago: number }[];
  /** 还没有办完的约定，日子可能还没到。这次谈话里记了答复、登记了接通，它就算办完，所以不管从哪里开始谈都要看得到。 */
  appointment: Pick<DueAppointment, 'date' | 'time' | 'reason'> | null;
};

/** suitable 是适合：layer 是 contact 的不看，别的都满足。contactable 是能联系：全部满足。 */
type Verdict = { campaign: string; label: string; suitable: boolean; contactable: boolean };
export type Explained = Verdict & { conditions: Condition[] };
/** 已经推荐了的，failed 和 suppressed 都是空的。客户来问时，failed 里只有适不适合的条件，谢绝营销的除外。 */
export type WhyNot = Verdict & { failed: Condition[]; suppressed: Held | null };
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
export const OUTCOMES = { accepted: '采纳', declined: '婉拒', callback: '约时间', not_mentioned: '未提及' } as const;
export type Outcome = keyof typeof OUTCOMES;
/** 婉拒的原因，和本体里 declineReason 的取值相同。 */
export const DECLINE_REASONS = {
  not_needed: '暂时不需要', low_return: '收益或利率不满意', term_mismatch: '期限不合适', elsewhere: '已经在别的银行办了', risk_worry: '担心风险', other: '其他',
} as const;
export type DeclineReason = keyof typeof DECLINE_REASONS;

// ---------- 客户来问：三样需要和合适的产品，见实施计划第 16 节 M8 ----------

/** 能接受的波动，和本体里 fluctuation 的取值相同。 */
export const FLUCTUATIONS = { none: '不能亏', small: '小幅', large: '较大' } as const;
export type Fluctuation = keyof typeof FLUCTUATIONS;
/** 多久，写成 26d、6m、1y。是哪一天由程序从基准日往后数。 */
export type Span = string;
/** 客户的需要，没有填的是空的。available_in 是钱几天后才到手，空的是现在就能动用；needed_in 是多久要用。 */
export type Needs = { amount: number | null; available_in: Span | null; needed_in: Span | null; fluctuation: Fluctuation | null };

/** 产品没有列进来的原因。 */
export type Bar =
  | 'off_sale' // 停售
  | 'no_level' | 'expired' | 'minor' | 'over_level' // 没有风险等级，测评过期，未满 18 周岁，超过客户的等级
  | 'senior' // 满 65 周岁，产品在 4 级以上，要走专门的流程
  | 'not_alongside' // 主动联系时，这一通讲的活动写着不讲这类产品
  | 'fluctuation' | 'minimum' | 'term'; // 超过能接受的波动，不够起购，赶不上用钱。只有这三样能放宽

/** 产品正在做的活动：客户适合，名额还有。 */
export type ProductCampaign = Pick<RecommendedItem, 'campaign' | 'label' | 'benefit' | 'disclosure'> & { /** 含当天。 */ valid_to: string };
/** 能卖给这位客户的一款产品。 */
export type FitProduct = {
  name: string;
  /** 产品类的中文名。 */
  class: string;
  /** 存款不分级，是空的。 */
  risk_level: number | null;
  /** 没有固定期限的是空的。 */
  term_days: number | null;
  /** 没有要求的是空的。 */
  min_amount: number | null;
  /** 从钱能动用的那天买起，哪天到期。没有固定期限的是空的。 */
  ends_on: string | null;
  /** 产品类的必须披露语，存款没有。 */
  disclosure: string | null;
  campaigns: ProductCampaign[];
};
/** 没有列进来的一款。只写名字和原因，期限和起购金额不给。 */
export type UnfitProduct = { name: string; class: string; reasons: { bar: Bar; /** 例如“4 级，超过客户的 3 级”。 */ text: string; /** 赶不上用钱的，哪天到期。不能卖给客户的不写。 */ ends_on?: string }[] };
export type FoundProducts = {
  as_of: string;
  /** 照哪几样需要找的，日子是算好的。 */
  needs: Needs & { available_on: string; needed_by: string | null };
  /** 期限短的在前，没有固定期限的最前。 */
  products: FitProduct[];
  unfit: UnfitProduct[];
  /** 一款都没有时，放宽哪一样会多出哪几款。放宽了也没有的不写。 */
  relax: { need: 'amount' | 'needed_in' | 'fluctuation'; adds: string[] }[];
};
/** 能卖给这位客户，只是不合这次的需要：内容照给，再写上哪样不合。 */
export type MismatchedProduct = FitProduct & Pick<UnfitProduct, 'reasons'>;
/** 放在一起比的，照问的先后。不能卖的只有名字和原因。 */
export type ComparedProducts = { products: (FitProduct | MismatchedProduct | UnfitProduct)[] };

/** 客户问完产品怎么说，和本体里 inquiryAnswer 的取值相同。 */
export const INQUIRY_ANSWERS = { wanted: '想买', thinking: '再想想', callback: '约时间' } as const;
export type InquiryAnswer = keyof typeof INQUIRY_ANSWERS;

/** 各查询工具返回什么。 */
export type Results = {
  find_products: FoundProducts;
  compare_products: ComparedProducts;
  recommend: Recommendations;
  explain: Explained;
  why_not: WhyNot;
  campaign_detail: CampaignDetail;
};
/** 工具的名字。动作不能和它们重名。 */
export const QUERY_TOOLS: Record<keyof Results, true> = { recommend: true, explain: true, why_not: true, campaign_detail: true, find_products: true, compare_products: true };
export type ToolUse = { [N in keyof Results]: { name: N; args: unknown; result: Results[N] } }[keyof Results];

/** 助手提议的动作。客户经理确认了，把 action 和 params 原样提交。 */
export type Proposal = {
  action: string;
  /** 动作的中文名。 */
  label: string;
  params: Record<string, string | boolean>;
  /** 填了什么，给客户经理看。 */
  fields: { label: string; value: string }[];
};
/** 提交了的动作。同一件事提交了几次的，以 action_id 最大的为准。 */
export type Submission = Proposal & { action_id: number };

/** 客户经理，签入时选。 */
export type Operator = { id: string; name: string };

// ---------- 主动联系的首页和名单，见实施计划第 16 节 M8。都只认工号，还没有会话 ----------

/** 约好联系、日子已经到了的一位客户。 */
export type DueAppointment = {
  customer_id: string;
  date: string;
  /** 过了几天，今天的是 0。 */
  days_over: number;
  /** 例如 15:30。没有约几点的是空的。 */
  time: string | null;
  reason: string;
  /** 约好谈哪个活动，没有选的是空的。 */
  campaign: { name: string; label: string } | null;
  /** 从哪种情况约的，就进哪个页面：outreach 主动联系，inquiry 客户来问。 */
  kind: 'outreach' | 'inquiry';
  /** 周岁。 */
  age: number;
  /** 名下活期存款合计，单位是元。没有活期的是 0。 */
  demand: number;
  maturing: Maturing | null;
};
/** 没有约过、30 天内有钱到期的一位客户，现在能联系。 */
export type DueSoon = {
  customer_id: string;
  /** 周岁。 */
  age: number;
  maturing: Maturing;
  /** 先讲哪个活动：能联系的里面优先级最高的。开始谈话时带上它。 */
  campaign: string;
  /** 能为几个活动联系，名额用完的不算。 */
  campaigns: number;
};
/** 一个正在做的活动，在一位客户经理手上是什么样。 */
export type CampaignAtHand = {
  campaign: string;
  label: string;
  /** 截止日，含当天。 */
  valid_to: string;
  /** 还有几天截止，今天截止的是 0。 */
  days_left: number;
  /** 全行还剩几个名额，不限的是空的。 */
  quota_left: number | null;
};
export type Home = {
  release: number;
  as_of: string;
  /** 过得久的在前，同一天的按时间，没有约几点的在后。 */
  appointments: DueAppointment[];
  /** 没有约过、钱快到期的。total 是一共几位，customers 只有排在最前面的几位。约好了的不在里面。 */
  due_soon: { total: number; customers: DueSoon[] };
  /** 快截止的在前。名额用完的不在里面。contacted 是记过采纳、婉拒或约时间的客户，contactable 和名单是同一批人。 */
  campaigns: (CampaignAtHand & { contacted: number; contactable: number })[];
};

/** 30 天内到期的存款或理财，最近的那一笔。 */
export type Maturing = { name: string; amount: number; due_in: number };
/** 一个活动，客户经理打之前要知道的，和客户可能会问的。都出自活动文档、本体和产品目录，不经过模型。 */
export type Guide = { before: string[]; questions: { ask: string; say: string }[] };

/** 名单里的一位客户。 */
export type Candidate = {
  customer_id: string;
  /** 照活动的排法算出来的数。活动没有写排法的，或者算不出来的，是空的。 */
  measure: number | null;
  maturing: Maturing | null;
  /** 近 30 天接通过几次电话。 */
  connected_calls: number;
  /** 今天打了几次没有接通。 */
  missed_today: number;
  /** 还能为几个别的活动联系，名额用完的不算。 */
  other_campaigns: number;
};
export type CallList = CampaignAtHand & {
  release: number;
  as_of: string;
  /** 名单照哪个数从大到小排，活动没有写的是空的。 */
  order: { label: string; unit: string | null } | null;
  /** 排好了的。名额用完的是空的。 */
  customers: Candidate[];
};
/** 一位客户为什么在名单里，为什么排在这里。 */
export type Candidacy = Verdict & {
  release: number;
  as_of: string;
  customer_id: string;
  conditions: Condition[];
  /** 规则管不到、由程序核对的：约好的日子、今天没接通几次、名额。 */
  checks: Pick<Condition, 'text' | 'status' | 'shown'>[];
  /** 排在第几位，名单一共几位，因为什么。打开名单以后刚离开名单的是空的。 */
  place: { rank: number; of: number; reason: string } | null;
};

/** 用固定话术的原因。 */
export const FIXED_REASONS = {
  nothing_suitable: '没有能推荐的活动，不用模型写',
  check_failed: '模型写了两稿，都没有通过出口检查',
  model_failed: '模型没有答上来',
  over_budget: '今天的模型用量到上限了，明天再用',
  too_many_calls: '模型查了几次，还没有给出回复',
} as const;
export type FixedReason = keyof typeof FIXED_REASONS;

/** 给客户经理看的一条回复。 */
export type Reply = {
  /** 会话里的第几条消息。确认提议时带上它。 */
  seq: number;
  text: string;
  /** 模型写的、通过了出口检查的是 null。 */
  fixed: FixedReason | null;
  /** 这一轮查了什么。 */
  tools: ToolUse[];
  /** 这一轮提议的动作，客户经理确认了才写。 */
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
  /** 接了数据：有表，有规则，或者写在 campaigns.ttl 里。没接的圈不出人，也数不出条数。 */
  connected: boolean;
  /** 没接数据，可是照名称看，表里有它的持有，有几笔。看不出来的是空的。 */
  missed: number | null;
  /** 只要挪一个数就能改的客群，这个数现在是多少。别的是空的。 */
  gate: Gate | null;
};
/** 客群的门槛，例如“近 3 个整月的月日均资产平均不低于”50“万元”。value 是口径里写的数，说的时候除以 scale。 */
export type Gate = { phrase: string; value: number; scale: number; unit: string };
export type OntologyProperty = Term & {
  /** 哪个类的。 */
  of: string;
  type: string;
  unit: string | null;
  /** 必填、取值范围。 */
  limits: string[];
  /** 枚举的取值，code 是数据里存的。 */
  values: { name: string; code: string; label: string; comment: string | null }[];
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
  /** 现在能联系几位。还没有算好的是空的，再取一次 Contactable。 */
  contactable: number | null;
  conditions: { layer: Condition['layer']; text: string; source: string; /** 文档里的原句，策略的条件没有。 */ quote: string | null }[];
  /** 谁的条件里指定了它，例如“采纳过这个活动”。 */
  usage: Usage;
};
export type OntologyAction = Named & {
  /** 助手能不能提议。 */
  assistant: boolean;
  params: { label: string; optional: boolean; choices: string[] }[];
  /** 不满足时怎么说。 */
  requires: string[];
  /** when 是填了哪一项才写，总要写的是空的。 */
  writes: { kind: 'update' | 'create'; class: string; when: string | null; set: { property: string; column: string; value: string }[] }[];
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
  /** 每张表的数据接到哪些类上。 */
  tables: { name: string; classes: string[] }[];
  /**
   * 改了 from，to 直接跟着变：类到换算、函数、客群、策略、活动，换算到函数，函数到客群，策略到活动，一直往右。
   * 隔着一层的不写，写的是两步。没接数据的类不在里面。
   */
  flow: { from: string; to: string }[];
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

/** 活动文档里说到门槛的那一句。 */
export type GateQuote = { campaign: string; label: string; text: string };
/** 门槛挪到每一处，圈到几位，用到它的活动各能联系几位。 */
export type Sweep = Gate & {
  segment: string;
  label: string;
  /** 用到这个客群的活动。 */
  campaigns: { name: string; label: string }[];
  /** 图上一根柱子隔多少，是 points 间隔的整数倍。 */
  step: number;
  /** 从小到大，间隔相同。contactable 和 campaigns 一一对应。 */
  points: { value: number; count: number; contactable: number[] }[];
  /** 文档里写着现在这个数的，改了以后就对不上了。 */
  quotes: GateQuote[];
};
/** 每个活动现在能联系几位，和算的时候是哪个发布、哪个基准日。 */
export type Contactable = Pick<Ontology, 'release' | 'as_of'> & { counts: Record<string, number> };
/** 页头上的数：还有几条候选没有处置，几个发布等着复核或者启用。 */
export type Todo = { extraction: number; releases: number };

// ---------- 抽取页，见实施计划第 16 节的 M7 ----------

export const REJECT_REASONS = { no_data: '数据里没有', duplicate: '和已有的重复', not_concept: '不是业务概念' } as const;
export type RejectReason = keyof typeof REJECT_REASONS;

/** 采纳时人可以改的。comment 是说明；parent 是类的上级，或者属性、关系属于哪个类，不用选的是空的。 */
export type Adoption = { name: string; label: string; comment: string | null; parent: string | null };
/** 怎么处置。合并是把这个说法加成 into 的同义词。 */
export type Disposal =
  | { status: 'adopted'; adoption: Adoption }
  | { status: 'merged'; into: string }
  | { status: 'rejected'; reason: RejectReason };
/** 没有处置过的是 pending。written 是已经写进文件，写了就不能在这里反悔。 */
export type Ruling = { status: 'pending' } | (Disposal & { by: string; at: string; written: boolean });

export type CandidateSource = 'tables' | 'rules' | 'documents';
export type ReviewedCandidate = {
  id: string;
  source: CandidateSource;
  kind: 'class' | 'subclass' | 'property' | 'relation' | 'inverse' | 'derived' | 'segment' | 'function' | 'synonym';
  /** 默认的名字，采纳时先填着它。同义词的 parent 是它说的那一条。 */
  proposed: Adoption;
  definition: string;
  /** 出处。line 找不到的是空的；quote 是文档里的原句，只有文档来的有。 */
  places: { file: string; line: number | null; quote: string | null }[];
  /** 数据里有多少，说成一句中文。没有数据可数的是空的。 */
  data: string | null;
  /** 写进口径会怎么样，说成一句中文。 */
  rules: string;
  /** 采纳之前要知道的，例如数据里没有这个产品类，条件会永远成立。 */
  warnings: string[];
  /** 采纳不了的原因，能采纳的是空的。 */
  blocked: string | null;
  ruling: Ruling;
};
export type Extracted = {
  release: number;
  /** 各个来源上一次什么时候抽的，没有抽过的是空的。 */
  extracted_at: Record<CandidateSource, string | null>;
  candidates: ReviewedCandidate[];
  /** 可以选作上级、属于、合并到哪一条的。 */
  terms: { name: string; label: string; kind: 'class' | 'property' | 'relation' }[];
  /** 在页面上改了定义，等着和候选一起写的。 */
  changes: PendingChange[];
  /** 这里能不能写文件。容器里不能，写明原因。 */
  read_only: string | null;
};
/** 写进文件之前先看的：每个文件加哪几行、换掉哪几行。ids 是这一次要写的候选，changes 是要写的改动。 */
export type WritePlan = {
  ids: string[];
  changes: string[];
  /** 原文后来又变了的改动，这一次不写，要重新改。 */
  skipped: string[];
  /** 查询会变的活动，圈到的人可能会变。 */
  affected: string[];
  files: { file: string; hunks: { line: number; removed: string[]; added: string[] }[] }[];
  /** 核对出来的问题，有就写不了。 */
  problems: string[];
  /** 写完还要人做的。 */
  after: string[];
  /** 照这份计划写。文件在这期间变过，就对不上，要重新看。 */
  token: string;
};
/** 照这样采纳一条，文件里会加哪几行。refused 是为什么不能这样采纳，能采纳的是空的。 */
export type AdoptionPreview = { refused: string | null; files: WritePlan['files'] };
/** 写了哪几个文件。 */
export type WrittenFiles = { files: string[] };

// ---------- 在页面上改定义，见实施计划第 16 节的 M7 ----------

/** 填表能改的几项。没有的那一项就是不能改：取值没有单位，客群不能换上级，没有写在 shapes.ttl 里的没有限制。 */
export type TermFields = {
  label: string;
  synonyms: string[];
  comment: string | null;
  unit?: string | null;
  /** 类的直接上级。 */
  parent?: string | null;
  /** 日期怎么换算。 */
  derivation?: keyof typeof DERIVATION_WORDS;
  /** range 是空的就不是数字，没有大小可限。 */
  limits?: { required: boolean; range: { min: number | null; max: number | null } | null };
};
export const DERIVATION_WORDS = { yearsSince: '过了几周年', monthsSince: '过了几个整月', daysSince: '过了几天', daysUntil: '还有几天' } as const;
/** 填好的表，整份原文，或者客群的新门槛。门槛写的是口径里的数，本体里的说明跟着改。 */
export type NewDefinition = { fields: TermFields } | { text: string } | { gate: number };
/** 改了还没有写进文件的。target 是英文名，或者函数、客群的文件；name 都是英文名；stale 是原文后来又变了，写不进去，要重新改。 */
export type PendingChange = { target: string; name: string; title: string; by: string; at: string; stale: boolean };
/** 打开一条来改。definition 是工作目录里现在的样子，存着待写的就是待写的样子。 */
export type Editable = {
  target: string;
  title: string;
  definition: NewDefinition;
  /** 可以选作上级的类，不能换上级的是空的。 */
  parents: { name: string; label: string }[];
  /** 从正在运行的发布到工作目录，这一条哪里不一样。 */
  drift: WritePlan['files'];
  change: PendingChange | null;
  read_only: string | null;
};
/** 这样改会动哪几行。refused 是为什么存不了，能存的是空的；problems 里也有别的文件的，要一起改好才写得进去。 */
export type CheckedDefinition = { refused: string | null; files: WritePlan['files']; problems: RefusedFiles['problems']; /** 看过的就是这几行。直接写进文件时带上，文件在这期间变过就对不上，要重新看。 */ token: string };

// ---------- 发布页 ----------

/** 复核一处改动。退回的要写原因。 */
export type ReviewMark = { verdict: 'passed' | 'returned'; reason: string | null; by: string; at: string };
/** 和正在运行的发布相比的一处改动，一条定义算一处。 */
export type ReleaseChange = {
  /** 文件和定义的名字，同一个发布里不重复。 */
  id: string;
  file: string;
  title: string;
  kind: 'added' | 'changed' | 'removed';
  /** 一条一条说成中文，从什么改成什么。 */
  says: string[];
  before: string | null;
  after: string | null;
  review: ReviewMark | null;
  /** 讲的是哪一样，英文名。一样东西的声明和口径在两个文件里，是两处，这个名字相同。 */
  subject: string;
  /** 说成几个字，例如“新客群”“新关系”“改说明”。 */
  sort: string;
  /** 补一句说明，例如“圈到 57,308 人，还没有活动用”“由约定日期换算”。没有可说的是空的。 */
  note: string | null;
  /** 会动到哪些客群和活动，英文名，人数在 segments 和 counts 里。空数组是不动到人；没有算过人数的是 null。说不准是哪一处引起的，几处都写上。 */
  moves: string[] | null;
  /** 只挪了客群的门槛时，从多少挪到多少。 */
  gate: GateChange | null;
};
/** before、after 是口径里写的数。 */
export type GateChange = Omit<Gate, 'value'> & {
  before: number;
  after: number;
  /** 因此离开或者进来的人，照他们自己的数分档。没有算过的是空的。 */
  people: { side: 'left' | 'joined'; count: number; bins: { from: number; to: number; count: number }[] } | null;
  /** 还写着原来那个数的活动文档。 */
  quotes: GateQuote[];
};
/** running 正在运行；ready 能启用；in_review 等复核；returned 有退回的，启用不了。 */
export const RELEASE_STATES = { running: '正在运行', ready: '能启用', in_review: '等复核', returned: '有退回的' } as const;
export type ReleaseState = keyof typeof RELEASE_STATES;
export type ReleaseSummary = { id: number; state: ReleaseState; created_by: string | null; reviewed_by: string | null; created_at: string };
/** 一个活动的人数变化。例子不带客户号，是没过的条件和折算后的实际值。 */
export type CountChange = { campaign: string; label: string; before: number; after: number; added: number; removed: number; added_examples: string[]; removed_examples: string[] };
/** 一个客群的人数变化。新加的客群没有 before。 */
export type SegmentChange = { segment: string; label: string; before: number | null; after: number; added: number; removed: number };
export type ReleaseDetail = ReleaseSummary & {
  /** 提交时正在运行的是哪个，改动和人数都和它比。命令行存的没有记，是空的。 */
  against: number | null;
  changes: ReleaseChange[];
  /** 没有算过的是空的。 */
  counts: CountChange[] | null;
  /** 2027-01-01 以前提交的没有算，是空的。 */
  segments: SegmentChange[] | null;
};
export type Releases = {
  as_of: string;
  /** 工作目录里还没有提交的改动，没有的是空的。 */
  working: ReleaseChange[];
  releases: ReleaseSummary[];
};
/** 提交时检查不过，状态码是 409。at 是条件的位置，例如 when.all[0].is_a；line 说不出来的是空的。 */
export type RefusedFiles = { error: string; problems: { file: string; line: number | null; at: string; message: string }[] };
