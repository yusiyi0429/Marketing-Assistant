import type { Health } from '../../src/api.ts';

/** 服务没有照办。status 是状态码，连不上的是空的；message 是服务给的说明，可以直接给坐席看。 */
export class Refused extends Error {
  readonly status: number | null;

  constructor(status: number | null, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method, ...(body !== undefined && { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }),
  }).catch(() => null);
  // 服务没有起来时，开发服务器代答一个空的 500
  const answer = await res?.json().catch(() => null) as (T & { error?: string }) | null | undefined;
  if (!res?.ok || !answer) throw new Refused(res?.status ?? null, answer?.error ?? '连不上服务，看看 pnpm dev 还在不在运行');
  return answer;
}
export const get = <T>(path: string) => request<T>('GET', path);
export const post = <T>(path: string, body: unknown) => request<T>('POST', path, body);

/** 有进程没起来时状态码是 503，内容照样有用。连不上服务是空的。 */
export const health = (): Promise<Health | null> => fetch('/healthz').then((res) => res.json() as Promise<Health>).catch(() => null);
