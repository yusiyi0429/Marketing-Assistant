// 坐席页面怎么存：点了先显示，存不下来的要说，挂断时补上，不能写错、写漏。服务是假的，记得写下过什么。
import { beforeEach, expect, test, vi } from 'vitest';
import type { Proposal } from '../../src/api.ts';
import { useCall } from '../../web/src/call.ts';

/** 页面只用到 React 的这两样，照它们的约定做一份：再渲染一遍，看到的是最新的状态。 */
const react = vi.hoisted(() => ({ slots: [] as unknown[], at: 0 }));
vi.mock('react', () => ({
  useState: (initial: unknown) => {
    const i = react.at++;
    if (!(i in react.slots)) react.slots[i] = initial;
    return [react.slots[i], (next: unknown) => { react.slots[i] = typeof next === 'function' ? next(react.slots[i]) : next; }];
  },
  useRef: (current: unknown) => (react.slots[react.at++] ??= { current }),
}));
const page = () => {
  react.at = 0;
  return useCall({ id: '1001', name: '林一' });
};

/** 坐席说“记一下”时助手提议的。 */
const PROPOSED = vi.hoisted((): Proposal => ({ action: 'log_feedback', label: '记反馈', params: { campaign: 'A', outcome: 'accepted', note: '想先看看' }, fields: [] }));

/** trouble 是接下来几次提交会怎样，写完了就都正常。down 连不上，lost 写下了但回话丢了。gate 是先不回话，等它。 */
const service = vi.hoisted(() => ({ written: [] as string[], trouble: [] as ('down' | 'lost' | 'ok')[], gate: Promise.resolve(), sessions: 0 }));
vi.mock('../../web/src/http.ts', async (original) => {
  const { Refused } = await original<typeof import('../../web/src/http.ts')>();
  const LOST = '连不上服务';
  const optedOut = () => service.written.some((w) => w.endsWith('谢绝营销'));
  return {
    Refused,
    get: async (path: string) => (path.endsWith('/customer') ? { opted_out: optedOut() }
      : { items: optedOut() ? [] : ['A', 'B'].map((campaign, i) => ({ campaign, label: campaign, rank: i + 1 })), suppressed: [] }),
    post: async (path: string, body: { text?: string; params: { campaign?: string; outcome?: string } }) => {
      if (path === '/api/sessions') return { session_id: `第${++service.sessions}通` };
      const [, , , session, , action] = path.split('/');
      if (action === undefined) return { seq: 1, text: '您好', fixed: null, tools: [], proposals: body.text === '记一下' ? [PROPOSED] : [], ms: 1 };
      const how = service.trouble.shift() ?? 'ok';
      await service.gate;
      if (how === 'down') throw new Refused(null, LOST);
      const what = { log_feedback: `${body.params.campaign} ${body.params.outcome}`, log_contact: '触达', opt_out: '谢绝营销' }[action]!;
      if (action !== 'log_feedback' && service.written.includes(`${session} ${what}`)) throw new Refused(409, `已经登记过${what}`);
      service.written.push(`${session} ${what}`);
      if (how === 'lost') throw new Refused(null, LOST);
      return { action_id: service.written.length };
    },
  };
});

beforeEach(async () => {
  react.slots.length = 0;
  Object.assign(service, { written: [], trouble: [], gate: Promise.resolve(), sessions: 0 });
  await page().answer('900000111');
});
const WROTE = (...what: string[]) => what.map((w) => `第1通 ${w}`);
/** 从现在起服务先不回话，返回的函数让它接着回。 */
const hold = () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  service.gate = promise;
  return resolve;
};

test('挂断：没有记的记成未提及，客户答复过的登记一次触达，回到等来电', async () => {
  await page().record('A', 'accepted');
  await page().hangUp();
  expect(service.written).toEqual(WROTE('A accepted', 'B not_mentioned', '触达'));
  expect(page().call).toBeNull();
});
test('挂断：一个都没有提到，不登记触达', async () => {
  await page().hangUp();
  expect(service.written).toEqual(WROTE('A not_mentioned', 'B not_mentioned'));
  expect(page().call).toBeNull();
});

test('没有记下来的，挂断时照原来点的再存一次，不记成未提及', async () => {
  service.trouble = ['down'];
  await page().record('A', 'accepted');
  expect(page().call!.outcomes.A).toBeUndefined();
  await page().hangUp();
  expect(service.written).toEqual(WROTE('A accepted', 'B not_mentioned', '触达'));
  expect(page().call).toBeNull();
});
test('还没存完就挂断，存不下来又补不上的，不登记触达，留在这一通', async () => {
  const release = hold();
  service.trouble = ['down', 'down'];
  const saving = page().record('A', 'accepted');
  const hangingUp = page().hangUp();
  release();
  await Promise.all([saving, hangingUp]);
  expect(service.written).toEqual(WROTE('B not_mentioned'));
  expect(page().call?.no).toBe(1);
  // 补上了才登记
  await page().record('A', 'accepted');
  expect(service.written).toEqual(WROTE('B not_mentioned', 'A accepted', '触达'));
});
test('改答复时没有存下来，照已经记下的登记触达，说清楚哪个没有记下', async () => {
  await page().record('A', 'callback');
  const release = hold();
  service.trouble = ['down', 'down'];
  const saving = page().record('A', 'not_mentioned');
  const hangingUp = page().hangUp();
  release();
  await Promise.all([saving, hangingUp]);
  expect(service.written).toEqual(WROTE('A callback', 'B not_mentioned', '触达'));
  expect(page().call).toMatchObject({ no: 1, outcomes: { A: 'callback', B: 'not_mentioned' }, unsaved: { A: { reason: '连不上服务' } } });
});
test('连着两次都没有存下来，退回没有记过的样子，不会一直显示还在存', async () => {
  const release = hold();
  service.trouble = ['down', 'down'];
  const saving = [page().record('A', 'accepted'), page().record('A', 'declined')];
  expect(page().call!.outcomes.A).toBe('declined');
  release();
  await Promise.all(saving);
  expect(page().call!.outcomes.A).toBeUndefined();
  expect(page().call!.unsaved.A).toMatchObject({ reason: '连不上服务' });
});
test('接连点两次，最后记下的是后点的', async () => {
  const release = hold();
  const saving = [page().record('A', 'accepted'), page().record('A', 'declined')];
  release();
  await Promise.all(saving);
  expect(service.written).toEqual(WROTE('A accepted', 'A declined'));
  expect(page().call!.outcomes.A).toBe('declined');
});

test('上一通挂断得慢，不会关掉正在接的下一通', async () => {
  const release = hold();
  const hangingUp = page().hangUp();
  page().open(null);
  await page().answer('900000121');
  release();
  await hangingUp;
  expect(page().call?.no).toBe(2);
});

test('触达写下了、回话丢了，再登记一次就好，不会一直说没有登记', async () => {
  await page().record('A', 'accepted');
  service.trouble = ['ok', 'lost'];
  await page().hangUp();
  expect(page().call?.untouched).toBe('连不上服务');
  await page().retouch();
  expect(page().call?.untouched).toBeNull();
  expect(service.written).toEqual(WROTE('A accepted', 'B not_mentioned', '触达'));
});
test('触达没有登记成，后来答复都改成未提及，就不用再登记', async () => {
  await page().record('A', 'accepted');
  service.trouble = ['ok', 'down'];
  await page().hangUp();
  expect(page().call?.untouched).toBe('连不上服务');
  await page().record('A', 'not_mentioned');
  expect(page().call?.untouched).toBeNull();
  expect(service.written).toEqual(WROTE('A accepted', 'B not_mentioned', 'A not_mentioned'));
});

test('谢绝营销写下了、回话丢了，页面也不再推荐', async () => {
  service.trouble = ['lost'];
  expect(await page().optOut('别再打了')).toBeNull();
  expect(page().call).toMatchObject({ customer: { opted_out: true }, cards: { items: [] } });
});
test('谢绝营销没有登记成，挂断时再登记一次，还不成就留在这一通', async () => {
  service.trouble = ['down', 'down'];
  expect(await page().optOut('别再打了')).toBe('连不上服务');
  await page().hangUp();
  expect(page().call).toMatchObject({ no: 1, unsaved: { opt_out: { reason: '连不上服务' } } });
  await page().retry('opt_out');
  expect(service.written).toContain('第1通 谢绝营销');
  expect(page().call!.unsaved.opt_out).toBeUndefined();
});

test('助手提议的确认了却没有存下来，挂断时补上，提议的卡片也变成已确认', async () => {
  await page().ask('记一下');
  service.trouble = ['down'];
  await page().confirm(page().call!.asked[0]!.reply!, 0);
  expect(page().call).toMatchObject({ outcomes: {}, asked: [{ confirmed: { 0: { error: '连不上服务' } } }] });
  await page().hangUp();
  expect(service.written).toEqual(WROTE('A accepted', 'B not_mentioned', '触达'));
  page().open(1);
  expect(page().call).toMatchObject({ outcomes: { A: 'accepted' }, asked: [{ confirmed: { 0: 'saved' } }] });
});
