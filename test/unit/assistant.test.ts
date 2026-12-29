// 对话循环：查什么、重写几次、什么时候改用固定话术、哪些消息留下来。模型用按脚本应答的假实现。
import type { ChatCompletionMessageParam } from 'openai/resources';
import { describe, expect, test, vi } from 'vitest';
import { compileActions } from '../../src/actions/compile.ts';
import { converse, forModel, openingPrompt, systemPrompt, type Tools } from '../../src/agents/assistant.ts';
import type { Proposal, RecommendedItem } from '../../src/api.ts';
import type { Llm } from '../../src/llm/client.ts';
import { scripted, type Line } from '../../src/llm/scripted.ts';
import { Rejected } from '../../src/rejected.ts';
import { definitionsFor, type Catalog } from '../../src/tools/tools.ts';
import { readSemantics, readTree } from '../fixtures.ts';

const semantics = readSemantics();
const catalog: Catalog = {
  semantics, campaigns: semantics.campaigns.map(({ name, label }) => ({ name, label })), proposals: ['log_feedback', 'opt_out'],
  definitions: definitionsFor(semantics.campaigns.map((c) => c.name), compileActions(readTree('actions'), semantics)),
};
/** 只有查询用得到的。 */
const queries = (call: Tools['call']): Tools => ({ call, propose: () => { throw new Error('没有要提议的'); } });
const RISK = '理财非存款，产品有风险，投资须谨慎。';
const detail = {
  campaign: 'PensionWeek', label: '养老理财体验周', class: '养老活动', valid_from: '2026-12-01', valid_to: '2027-01-31',
  benefit: '认购指定养老理财产品免收认购费，并赠送一次一对一养老规划咨询', disclosure: RISK, min_risk_level: 2,
};
const ASK_DETAIL: Line = { calls: [['campaign_detail', { campaign: 'PensionWeek' }]] };
const GOOD = `养老理财体验周到 1 月 31 日截止。${RISK}`;

const BEFORE: ChatCompletionMessageParam[] = [{ role: 'user', content: '之前问的' }, { role: 'assistant', content: '之前答的' }];
const QUESTION = { messages: [{ role: 'user' as const, content: '这个活动什么时候截止？' }], uses: [], opening: null, standing: { submitted: [], optedOut: false } };

/** 坐席问一句，模型照脚本答。 */
async function ask(lines: Line[], callTool: Tools['call'] = async () => detail) {
  const { llm, requests } = scripted(lines);
  const called: [string, unknown][] = [];
  const turn = await converse(llm, catalog, queries((name, args) => { called.push([name, args]); return callTool(name, args); }), BEFORE, QUESTION);
  return { ...turn, requests, called };
}
const shape = (messages: ChatCompletionMessageParam[]) => messages.map((m) => ('tool_calls' in m && m.tool_calls ? 'calls' : m.role));

test('先查再答。每个工具调用后面紧跟它的结果，提示词和工具每次都一样', async () => {
  const { text, fixed, messages, requests, called, uses, drafts } = await ask([{ calls: [['campaign_detail', { campaign: 'PensionWeek' }], ['why_not', { campaign: 'PensionWeek' }]] }, GOOD]);
  expect({ text, fixed, drafts }).toEqual({ text: GOOD, fixed: null, drafts: [{ text: GOOD, problems: [] }] });
  expect(called).toEqual([['campaign_detail', { campaign: 'PensionWeek' }], ['why_not', { campaign: 'PensionWeek' }]]);
  expect(uses.map((u) => u.name)).toEqual(['campaign_detail', 'why_not']);
  expect(shape(messages)).toEqual(['user', 'calls', 'tool', 'tool', 'assistant']);
  expect(messages.slice(2, 4).map((m) => (m as { tool_call_id: string }).tool_call_id)).toEqual(['call_1_0', 'call_1_1']);

  expect(shape(requests[1]!.messages)).toEqual(['system', 'user', 'assistant', 'user', 'calls', 'tool', 'tool']);
  for (const { messages: [system], ...rest } of requests) {
    expect(system).toEqual({ role: 'system', content: systemPrompt(catalog.campaigns) });
    expect(rest).toMatchObject({ purpose: 'assistant', thinking: false, json: false, tools: catalog.definitions });
  }
});

test('没有通过检查的，带着原因重写一次。没过的那一稿不留在对话里，留在记录里', async () => {
  const invented = `养老理财体验周年化 4.2%。${RISK}`;
  const { text, fixed, messages, requests, drafts } = await ask([ASK_DETAIL, invented, GOOD]);
  expect({ text, fixed }).toEqual({ text: GOOD, fixed: null });
  expect(drafts).toEqual([{ text: invented, problems: ['数字“4.2%”不在工具结果里'] }, { text: GOOD, problems: [] }]);
  expect(requests[2]!.messages.slice(-2)).toEqual([
    expect.objectContaining({ role: 'assistant', content: invented }), { role: 'user', content: expect.stringContaining('- 数字“4.2%”不在工具结果里') },
  ]);
  expect(shape(messages)).toEqual(['user', 'calls', 'tool', 'assistant']);
});

test('重写了还是不行，改用固定话术', async () => {
  const { text, fixed, messages, drafts } = await ask([ASK_DETAIL, '养老理财体验周保本。', '养老理财体验周很适合您。']);
  expect(fixed).toBe('check_failed');
  expect(text).toBe(`养老理财体验周：${detail.benefit}。活动时间 2026-12-01 至 2027-01-31。\n须原文告知：${RISK}`);
  expect(drafts.map((d) => d.problems)).toEqual([['“保本”是禁语'], [`介绍了“养老理财体验周”，没有把它的必须披露语写全：${RISK}`]]);
  expect(messages.at(-1)).toEqual({ role: 'assistant', content: text });
});

test('模型出错，把查到的说清楚。什么都没查到，请坐席换个问法', async () => {
  expect(await ask([ASK_DETAIL, new Error('timeout')])).toMatchObject({ fixed: 'model_failed', text: expect.stringContaining(RISK) });
  expect(await ask([new Error('500')])).toMatchObject({ fixed: 'model_failed', text: expect.stringContaining('换个问法'), drafts: [], uses: [] });
});

test('一轮最多调四次模型，第四次还要查，就不查了', async () => {
  const { fixed, text, requests, called, messages } = await ask([ASK_DETAIL, ASK_DETAIL, ASK_DETAIL, ASK_DETAIL, GOOD]);
  expect({ fixed, requests: requests.length, called: called.length }).toEqual({ fixed: 'too_many_calls', requests: 4, called: 3 });
  // 查到的照样告诉坐席，查了三次的只说一次
  expect(text).toBe(`养老理财体验周：${detail.benefit}。活动时间 2026-12-01 至 2027-01-31。\n须原文告知：${RISK}`);
  expect(shape(messages)).toEqual(['user', 'calls', 'tool', 'calls', 'tool', 'calls', 'tool', 'assistant']);
});

test('前面几轮查到的，后面可以接着说', async () => {
  const { messages: [, ...looked] } = await ask([ASK_DETAIL, GOOD]);
  const { fixed } = await converse(scripted(['1 月 31 日截止。']).llm, catalog, queries(async () => detail), [...BEFORE, ...looked], QUESTION);
  expect(fixed).toBeNull();
});

test('回复没有写完，当成没有通过', async () => {
  const { llm } = scripted(['养老理财体验周到', '没有查到。']);
  let calls = 0;
  const cut: Llm = async (request) => ({ ...await llm(request), complete: ++calls > 1 });
  const { text, drafts } = await converse(cut, catalog, queries(async () => detail), BEFORE, QUESTION);
  expect({ text, problems: drafts.map((d) => d.problems) }).toEqual({ text: '没有查到。', problems: [['回复没有写完'], []] });
});

test('一轮里等模型合计 30 秒', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  const signals: unknown[] = [];
  const { llm } = scripted([ASK_DETAIL, GOOD]);
  await converse((request, signal) => { signals.push(signal); return llm(request); }, catalog, queries(async () => detail), BEFORE, QUESTION);
  expect(timeout.mock.calls).toEqual([[30_000]]);
  expect(signals).toEqual(Array(2).fill(timeout.mock.results[0]!.value));
  timeout.mockRestore();
});

test('参数不对的，告诉模型哪里不对。系统出错的，这一轮不答', async () => {
  const { requests, uses, text } = await ask([{ calls: [['why_not', { campaign: 'X', customer_id: '900000002' }]] }, '没有查到。'],
    async () => { throw new Rejected(400, '不认识参数 customer_id'); });
  expect(requests[1]!.messages.at(-1)).toEqual({ role: 'tool', tool_call_id: 'call_1_0', content: '{"error":"不认识参数 customer_id"}' });
  expect({ uses, text }).toEqual({ uses: [], text: '没有查到。' });
  await expect(ask([ASK_DETAIL], async () => { throw new Error('连不上数据库'); })).rejects.toThrow('连不上数据库');
});

test('参数不是合法的 JSON，也告诉模型', async () => {
  const { llm, requests } = scripted([ASK_DETAIL, '没有查到。']);
  const garbled: Llm = async (request) => {
    const reply = await llm(request);
    for (const c of reply.message.tool_calls ?? []) if (c.type === 'function') c.function.arguments = '{"campaign":';
    return reply;
  };
  await converse(garbled, catalog, queries(async () => detail), BEFORE, QUESTION);
  expect(requests[1]!.messages.at(-1)).toMatchObject({ role: 'tool', content: '{"error":"参数不是合法的 JSON"}' });
});

describe('提议动作', () => {
  const DECLINED = { campaign: 'PensionWeek', outcome: 'declined', note: '收益 4.2% 太低' };
  const PROPOSE: Line = { calls: [['log_feedback', DECLINED]] };
  const proposal: Proposal = {
    action: 'log_feedback', label: '记反馈', params: DECLINED,
    fields: [{ label: '活动', value: '养老理财体验周' }, { label: '客户的答复', value: '婉拒' }, { label: '备注', value: DECLINED.note }],
  };
  const ask = (lines: Line[], propose: Tools['propose'] = async () => proposal) => {
    const { llm, requests } = scripted(lines);
    return converse(llm, catalog, { call: async () => detail, propose }, BEFORE, QUESTION).then((turn) => ({ ...turn, requests }));
  };

  test('只提议，不算查到的。告诉模型还没有写下，照抄来的文字不还给它', async () => {
    const { text, proposals, uses, requests } = await ask([PROPOSE, '请确认：养老理财体验周记婉拒。']);
    expect({ text, proposals, uses }).toEqual({ text: '请确认：养老理财体验周记婉拒。', proposals: [proposal], uses: [] });
    expect(requests[1]!.messages.at(-1)).toMatchObject({ role: 'tool', content: '{"proposed":"记反馈","status":"等坐席确认，还没有写下","活动":"养老理财体验周","客户的答复":"婉拒"}' });
  });
  test('说已经记下的打回重写，还是这样说，就改用固定话术', async () => {
    const { drafts, text } = await ask([PROPOSE, '养老理财体验周已经记下婉拒。', '请确认。']);
    expect({ text, first: drafts[0]!.problems }).toEqual({ text: '请确认。', first: ['“养老理财体验周已经记下婉拒”说早了，还没有写下，坐席确认后才算'] });
    expect(await ask([PROPOSE, '已经记下。', '记好了。'])).toMatchObject({ fixed: 'check_failed', text: '记反馈等你确认：养老理财体验周，婉拒，收益 4.2% 太低。', proposals: [proposal] });
  });
  test('同样的提议说了两遍，只留一个', async () => expect((await ask([PROPOSE, PROPOSE, '请确认。'])).proposals).toEqual([proposal]));
  test('条件不满足的，告诉模型为什么', async () => {
    const { proposals, requests } = await ask([{ calls: [['opt_out', { quote: '别再打了' }]] }, '他登记过了，不用再记。'], async () => { throw new Rejected(409, '这位客户已经登记过谢绝营销'); });
    expect(proposals).toEqual([]);
    expect(requests[1]!.messages.at(-1)).toMatchObject({ content: '{"error":"这位客户已经登记过谢绝营销"}' });
  });
});

describe('开场', () => {
  const due = { id: 'R-12.2', layer: 'eligibility' as const, text: '持有 0 至 30 天内到期的定期存款', status: 'met' as const, shown: '1 笔，最近一笔 10 天后到期', source: 'x' };
  const { campaign, label, benefit, disclosure } = detail;
  const items: RecommendedItem[] = [{ campaign, label, rank: 1, conditions: [due], benefit, disclosure }];
  const result = { recommendation_id: 1, as_of: '2026-12-28', release: 1, items, suppressed: [] };
  const open = (lines: Line[], callTool: () => Promise<unknown> = async () => detail) => converse(scripted(lines).llm, catalog, queries(callTool), [], {
    messages: [{ role: 'user', content: openingPrompt(items) }, { role: 'tool', tool_call_id: 'opening', content: forModel(result) }],
    uses: [{ name: 'recommend', args: {}, result }], opening: result, standing: { submitted: [], optedOut: false },
  });
  const PITCH = `您好，您有一笔定期存款 10 天后到期。${label}，${benefit}。${RISK}您想了解一下吗？`;

  test('要求里写明快到期的那一笔，没有就只问好', () => {
    expect(openingPrompt(items)).toContain('先说客户关心的事：1 笔定期存款 10 天后到期。');
    expect(openingPrompt([{ ...items[0]!, conditions: [] }])).not.toContain('到期');
  });
  test('只讲排第一的活动，另外查了别的也不行', async () => {
    expect(await open([PITCH])).toMatchObject({ text: PITCH, fixed: null });
    const topUp = { ...detail, campaign: 'FundTopUp', label: '基金加仓季', benefit: '再次申购指定基金，申购费一折', disclosure: '基金有风险，投资须谨慎；基金过往业绩不预示未来表现。' };
    const both = `${PITCH}还有基金加仓季，申购费一折。${topUp.disclosure}`;
    const { text, drafts } = await open([{ calls: [['campaign_detail', { campaign: 'FundTopUp' }]] }, both, PITCH], async () => topUp);
    expect({ text, first: drafts[0]!.problems }).toEqual({ text: PITCH, first: expect.arrayContaining(['活动“基金加仓季”不在可以念给客户的内容里']) });
  });
  test('一直查，不写，就用程序拼的开场', async () => {
    expect(await open(Array(4).fill(ASK_DETAIL))).toMatchObject({ fixed: 'too_many_calls', text: expect.stringMatching(/^客户关心的事：.+10 天后到期。\n可以介绍养老理财体验周：/) });
  });
});
