// 读请求体，照结构核对。不对的都是 400，说明里写哪里不对。
import type { Context } from 'hono';
import * as z from 'zod';
import { Rejected } from '../rejected.ts';

async function bodyOf(c: Context): Promise<unknown> {
  const text = await c.req.text();
  try {
    return JSON.parse(text, (_key, value: unknown) => {
      if (typeof value === 'string' && value.includes('\0')) throw new Error('数据库存不下空字符');
      return value;
    });
  } catch {
    throw new Rejected(400, '请求体不是合法的 JSON，或者里面有空字符');
  }
}
export async function read<T>(c: Context, schema: z.ZodType<T, unknown>): Promise<T> {
  const parsed = schema.safeParse(await bodyOf(c));
  if (!parsed.success) throw new Rejected(400, z.prettifyError(parsed.error));
  return parsed.data;
}
