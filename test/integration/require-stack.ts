import { postgresRunning, fuseki, ontop, probe, runningPid } from '../../scripts/processes.ts';

/** 集成测试只用本项目自己起的三个进程，没起来就直接停，不逐条报连接失败。 */
export default async function requireStack(): Promise<void> {
  const down = [
    postgresRunning() ? null : 'postgres',
    runningPid(fuseki) !== null && (await probe(fuseki)) ? null : 'fuseki',
    runningPid(ontop) !== null && (await probe(ontop)) ? null : 'ontop',
  ].filter((name) => name !== null);
  if (down.length > 0) throw new Error(`没有运行：${down.join('、')}。先执行 pnpm stack:up`);
}
