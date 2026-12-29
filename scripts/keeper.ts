// 引擎容器的入口，看护 Fuseki 或 Ontop，见 src/engine/keeper.ts。用法：node scripts/keeper.ts fuseki | ontop
import { startKeeper } from '../src/engine/keeper.ts';

const kind = process.argv[2];
if (kind !== 'fuseki' && kind !== 'ontop') {
  console.error('用法：node scripts/keeper.ts fuseki | ontop');
  process.exit(2);
}
await startKeeper(kind);
console.log(`${kind} 的看护开始听了`);
