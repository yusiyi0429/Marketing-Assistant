// 费用按 token 数和价目表算，接口不返回费用。
import type { Usage } from './client.ts';

/** 每百万 token 多少美元，谷时价。2026-12-29 取自 https://api-docs.deepseek.com/quick_start/pricing */
const OFF_PEAK: Record<string, { cacheHit: number; cacheMiss: number; output: number }> = {
  'deepseek-flash': { cacheHit: 0.003, cacheMiss: 0.15, output: 0.6 },
  'deepseek-v4-pro': { cacheHit: 0.022, cacheMiss: 0.66, output: 1.98 },
};

/** 峰时是北京时间工作日 9–12 点和 14–18 点，价格翻倍。中国的法定节假日全天算谷时，这里没有判断，那几天会算多。 */
function isPeak(at: Date): boolean {
  const [day, hour] = [at.getUTCDay(), at.getUTCHours()];
  return day >= 1 && day <= 5 && ((hour >= 1 && hour < 4) || (hour >= 6 && hour < 10));
}

/** 合计。有一次不知道单价，合计就不知道。 */
export const sumCost = (costs: (number | null)[]): number | null => costs.reduce((sum, c) => (sum === null || c === null ? null : sum + c), 0);
export const showCost = (usd: number | null): string => (usd === null ? '不知道单价' : `${usd.toFixed(4)} 美元`);

/** 价目表里没有的模型返回 null。 */
export function costOf(model: string, usage: Omit<Usage, 'costUsd'>, at: Date): number | null {
  const price = OFF_PEAK[model];
  if (!price) return null;
  const offPeak = usage.cacheHitTokens * price.cacheHit + usage.cacheMissTokens * price.cacheMiss + usage.outputTokens * price.output;
  return (offPeak * (isPeak(at) ? 2 : 1)) / 1_000_000;
}
