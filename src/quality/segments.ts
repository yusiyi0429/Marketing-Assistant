// 客群的上下级只写在本体里，圈人时各看各的定义。下级的定义不引用上级，就会有人算下级却不算上级。
import type { Compiled } from '../rules/compile.ts';
import type { Problem } from '../rules/load.ts';
import { conjuncts, type Node } from '../rules/tree.ts';

/** 满足这个条件就一定属于的客群，引用的客群自己又引用的也算。写在“或”里的不一定，不算。 */
function* certainIn(definition: Node): Generator<string> {
  for (const node of conjuncts(definition)) {
    if (node.kind !== 'member' || node.negated) continue;
    yield node.segment.name;
    yield* certainIn(node.definition);
  }
}

/** 上下级都有定义的客群，下级的定义要保证满足上级。 */
export function looseSegments({ segments }: Pick<Compiled, 'segments'>): Problem[] {
  return segments.flatMap(({ segment, definition }) => {
    const above = segments.map((s) => s.segment).filter((s) => s.name !== segment.name && segment.ancestors.includes(s.name));
    // 只看最近的一级：再往上的由那一级自己引用，它没有引用，就报在它那里
    const nearest = above.filter((s) => !above.some((other) => other.name !== s.name && other.ancestors.includes(s.name)));
    const certain = new Set(certainIn(definition));
    return nearest.filter((s) => !certain.has(s.name)).map((s) => ({
      file: segment.definedIn!, line: null, at: 'when',
      message: `本体里${segment.label}（${segment.name}）是${s.label}（${s.name}）的下级，定义却不保证属于上级。在最外层的 all 里加一条 {is_a: ${s.name}}`,
    }));
  });
}
