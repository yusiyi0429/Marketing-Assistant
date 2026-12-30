import type { Operator } from '../../src/api.ts';

/** 工号或姓名里有这几个字的。开头就对上的在前，其余照工号。 */
export function matching(operators: Operator[], typed: string): Operator[] {
  const query = typed.trim();
  const at = ({ id, name }: Operator) => [id, name].map((text) => text.indexOf(query)).filter((i) => i >= 0);
  return operators.filter((o) => at(o).length > 0).toSorted((a, b) => Number(!at(a).includes(0)) - Number(!at(b).includes(0)));
}
