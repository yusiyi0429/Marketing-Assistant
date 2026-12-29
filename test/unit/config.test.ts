// 数据库和两个引擎默认都在本机，环境变量写了才连别处。连错了，造数会替换掉别的库里的表。
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { ROOT } from '../../src/config.ts';

const NAMES = 'LISTEN_HOST, PG, PG_EXTERNAL, KEEPERS, FUSEKI_SPARQL, ONTOP_SPARQL';
/** 配置在加载时读环境变量，所以另起一个进程看。 */
const configWith = (env: Record<string, string>) => JSON.parse(execFileSync(process.execPath, [
  '--input-type=module', '-e', `import { ${NAMES} } from ${JSON.stringify(join(ROOT, 'src/config.ts'))}; console.log(JSON.stringify({ ${NAMES} }));`,
], { env, encoding: 'utf8' })) as unknown;

test('没有环境变量：都在本机，只听本机，引擎自己起', () => {
  expect(configWith({})).toEqual({
    LISTEN_HOST: '127.0.0.1', PG: { host: '127.0.0.1', port: 55432, user: 'dev', database: 'postgres' }, PG_EXTERNAL: false,
    KEEPERS: {}, FUSEKI_SPARQL: 'http://127.0.0.1:33030/ont/sparql', ONTOP_SPARQL: 'http://127.0.0.1:38080/sparql',
  });
  // 只写了口令，仍然是本机的库
  expect(configWith({ DB_PASSWORD: 'x' })).toMatchObject({ PG: { host: '127.0.0.1', port: 55432 }, PG_EXTERNAL: false });
});

test('应用容器：库和引擎都在别的容器里，引擎由那边的看护起停', () => {
  expect(configWith({ LISTEN_HOST: '0.0.0.0', DB_HOST: 'db', DB_PORT: '5432', DB_PASSWORD: 'x', FUSEKI_HOST: 'fuseki', ONTOP_HOST: 'ontop' })).toEqual({
    LISTEN_HOST: '0.0.0.0', PG: { host: 'db', port: 5432, user: 'dev', database: 'postgres', password: 'x' }, PG_EXTERNAL: true,
    KEEPERS: { fuseki: 'http://fuseki:33000', ontop: 'http://ontop:33000' },
    FUSEKI_SPARQL: 'http://fuseki:33030/ont/sparql', ONTOP_SPARQL: 'http://ontop:38080/sparql',
  });
});
