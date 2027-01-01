// 坐席页面把一段话切成一句一行、标出必须披露语的办法。
import { describe, expect, test } from 'vitest';
import { clausesOf, linesOf, runsOf, scriptOf } from '../../web/src/speech.ts';

const FUND = '基金有风险，投资须谨慎；基金过往业绩不预示未来表现。';
/** 标出来的写在【】里，一行一个。 */
const shown = (text: string, disclosures: (string | null)[]) => linesOf(text, disclosures).map((line) => (line.must ? `【${line.text}】` : line.text));

test('一句一行，披露语整段标出来', () => {
  expect(shown(`您好，感谢您的来电。基金加仓季申购费一折。${FUND}您愿意了解一下吗？`, [FUND])).toEqual([
    '您好，感谢您的来电。', '基金加仓季申购费一折。', `【${FUND}】`, '您愿意了解一下吗？',
  ]);
});

test('披露语接在半句话后面，也单独一行。最后的标点换了，照样标得出来', () => {
  const wealth = ['理财非存款，产品有风险，投资须谨慎。'];
  expect(shown('需要提醒您，理财非存款，产品有风险，投资须谨慎！您看呢？', wealth)).toEqual(['需要提醒您，', '【理财非存款，产品有风险，投资须谨慎！】', '您看呢？']);
  expect(shown('先念“理财非存款，产品有风险，投资须谨慎”。“您看呢？”', wealth)).toEqual(['先念“', '【理财非存款，产品有风险，投资须谨慎”。】', '“您看呢？”']);
});

describe('要讲的、必须照念的、最后的问话分开放', () => {
  const wealth = '理财非存款，产品有风险，投资须谨慎。';
  test('披露语拿出来，最后那句问话也拿出来，中间问的留着', () => {
    expect(scriptOf(`您好，我是您的客户经理林一。您现在方便说话吗？认购费五折。${wealth}您愿意了解一下吗？`, wealth)).toEqual({ lines: ['您好，我是您的客户经理林一。', '您现在方便说话吗？', '认购费五折。'], ask: '您愿意了解一下吗？' });
  });
  test('带出披露语的半句跟着拿掉，别的半句补上句号', () => {
    expect(scriptOf(`认购费五折。需要提醒您的是，${wealth}`, wealth).lines).toEqual(['认购费五折。']);
    expect(scriptOf(`认购费五折，提醒您一句，${wealth}`, wealth).lines).toEqual(['认购费五折。']);
    expect(scriptOf(`我们有理财到期续接，认购费五折，${wealth}`, wealth).lines).toEqual(['我们有理财到期续接，认购费五折。']);
  });
  test('没有披露语、最后不是问话的，原样分行', () => {
    expect(scriptOf('您好。到网点可以优先叫号。', null)).toEqual({ lines: ['您好。', '到网点可以优先叫号。'], ask: null });
  });
});

test('披露语自己有两句的，不拆成两行', () => {
  const two = '额度有限。利率以购买当日公示为准。';
  expect(shown(`大额存单可以预约。${two}您要预约吗？`, [two])).toEqual(['大额存单可以预约。', `【${two}】`, '您要预约吗？']);
});

test('改了一个字的不标', () => {
  expect(shown('基金有风险，投资要谨慎；基金过往业绩不预示未来表现。', [FUND])).toEqual(['基金有风险，投资要谨慎；基金过往业绩不预示未来表现。']);
});

test('没有披露语的活动、空的披露语，都照常分行', () => {
  expect(shown('您好。\n\n到网点可以优先叫号', [null, '', '。'])).toEqual(['您好。', '到网点可以优先叫号']);
});

test('一段话里提到几个活动，各标各的，同一条出现两次也都标', () => {
  const card = '信用卡审批结果以我行最终审核为准，请理性消费、按时还款。';
  expect(runsOf(`${FUND}白金卡首年免年费。${card}${FUND}`, [card, FUND])).toEqual([
    { text: FUND, must: true }, { text: '白金卡首年免年费。', must: false }, { text: card, must: true }, { text: FUND, must: true },
  ]);
});

test('在停顿的地方切成分句，金额和时间不切开', () => {
  expect(clausesOf('首次开立并缴存满 1,000 元，赠送 50 元；每天 9:30 起办理：额满为止。')).toEqual(['首次开立并缴存满 1,000 元，', '赠送 50 元；', '每天 9:30 起办理：', '额满为止。']);
  expect(clausesOf('您愿意了解一下吗？')).toEqual(['您愿意了解一下吗？']);
});

test('一条披露语包含另一条时，标长的', () => {
  expect(shown('理财非存款，产品有风险，投资须谨慎。', ['理财非存款。', '理财非存款，产品有风险，投资须谨慎。'])).toEqual(['【理财非存款，产品有风险，投资须谨慎。】']);
});
