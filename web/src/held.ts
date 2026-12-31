import type { Explained, Held } from '../../src/api.ts';

/** 能联系却没有推，是因为什么。 */
export function heldBy({ reason, by }: Held): string {
  switch (reason) {
    case 'quota': return '名额已经用完了';
    case 'appointment_only': return by === null ? '这次只谈客户约好的事' : `这次只谈客户约好的${by}`;
    case 'exclusive_group': return `和${by}一次只推一个`;
    case 'not_alongside': return by === null ? '这次在谈产品，不讲它' : `不能和${by}在同一通里讲`;
    case 'top_n': return '这次推荐的个数满了';
  }
}

/** 适不适合和能不能联系是两回事，分开说。 */
export const verdictOf = ({ suitable, contactable }: Pick<Explained, 'suitable' | 'contactable'>): string =>
  (!suitable ? '不适合' : contactable ? '适合，能联系' : '适合，现在不能联系');
