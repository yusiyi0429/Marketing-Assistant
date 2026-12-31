import type { Health } from '../../src/api.ts';

/** 服务没有照办。status 是状态码，连不上的是空的；message 是服务给的说明，可以直接给人看；answer 是整个回答。 */
export class Refused extends Error {
  readonly status: number | null;
  readonly answer: unknown;

  constructor(status: number | null, message: string, answer: unknown = null) {
    super(message);
    this.status = status;
    this.answer = answer;
  }
}

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method, ...(body !== undefined && { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }),
  }).catch(() => null);
  // 服务没有起来时，开发服务器代答一个空的 500
  const answer = await res?.json().catch(() => null) as (T & { error?: string }) | null | undefined;
  if (!res?.ok || !answer) throw new Refused(res?.status ?? null, answer?.error ?? '连不上服务，看看 pnpm dev 还在不在运行', answer);
  return answer;
}
export const get = <T>(path: string) => request<T>('GET', path);
export const post = <T>(path: string, body: unknown) => request<T>('POST', path, body);

/** 有进程没起来时状态码是 503，内容照样有用。连不上服务是空的。 */
export const health = (): Promise<Health | null> => fetch('/healthz').then((res) => res.json() as Promise<Health>).catch(() => null);

/** 服务为什么用不了，和怎么办。没有问题是空的。 */
export function troubleIn(state: Health | null): string | null {
  if (state === null) return '连不上服务，看看 pnpm dev 还在不在运行';
  const down = Object.entries(state.services).filter(([, up]) => !up).map(([name]) => name);
  if (down.length > 0) return `没有运行：${down.join('、')}，先执行 pnpm stack:up`;
  return state.release === null ? '还没有生效的发布，先执行 pnpm stack:up' : null;
}

/**
 * 取一份要经过引擎的内容，返回的函数是不要了。引擎停着时，服务要等它 15 秒才回话，所以一秒没有回来就先问一声怎么了；
 * 正在切换发布的话，等它回来了照样给 got。
 */
export function fetching<T>(ask: () => Promise<T>, got: (answer: T) => void, failed: (trouble: string) => void): () => void {
  let over = false;
  const why = () => health().then(troubleIn);
  setTimeout(() => { if (!over) void why().then((trouble) => { if (!over && trouble !== null) failed(trouble); }); }, 1_000);
  ask().then((answer) => {
    if (!over) got(answer);
    over = true;
  }, async (e: Refused) => {
    const trouble = e.status !== null && e.status < 500 ? e.message : await why() ?? e.message; // 四百多的是请求本身不对，说明里已经写了
    if (!over) failed(trouble);
    over = true;
  });
  return () => { over = true; };
}
