import { wan } from './format.ts';
import { sideOf } from './scale.ts';
import type { Maturing } from '../../src/api.ts';

/** 从今天到 30 天后的一条线，方块在哪里就是还有几天到期，越大钱越多。 */
export const Maturity = ({ maturing: { amount, due_in: days } }: { maturing: Maturing }) => {
  const side = sideOf(amount);
  return (
    <span role="img" aria-label={`${days === 0 ? '今天' : `${days} 天后`}到期，${wan(amount)}`} className="relative block h-7 min-w-0 flex-1">
      <i className="absolute inset-x-0 top-3.5 h-px bg-rule" /><i className="absolute top-2.5 left-0 h-2.25 w-px bg-rule" /><i className="absolute top-2.5 right-0 h-2.25 w-px bg-rule" />
      <i className="absolute bg-foreground" style={{ width: side, height: side, top: 14.5 - side / 2, left: `calc(${(100 * days) / 30}% - ${side / 2}px)` }} />
    </span>
  );
};
