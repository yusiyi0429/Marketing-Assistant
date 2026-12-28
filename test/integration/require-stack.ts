import { connect } from '../../src/db/client.ts';
import { devStack, isUp, postgresRunning } from '../../src/engine/processes.ts';
import { changedFiles } from '../../src/engine/release.ts';

/** 集成测试只用本项目自己起的三个进程，没起来就直接停，不逐条报连接失败。 */
export default async function requireStack(): Promise<void> {
  const down = [
    postgresRunning() ? null : 'postgres',
    (await isUp(devStack.fuseki)) ? null : 'fuseki',
    (await isUp(devStack.ontop)) ? null : 'ontop',
  ].filter((name) => name !== null);
  if (down.length > 0) throw new Error(`没有运行：${down.join('、')}。先执行 pnpm stack:up`);

  // 语义层的测试查的是正在运行的发布，它和工作目录不一样的话，测的就不是正在改的东西
  const client = await connect();
  const changed = await changedFiles(client).finally(() => client.end());
  if (changed.length > 0) throw new Error(`正在运行的发布和工作目录不同：${changed.join('、')}。先执行 pnpm release:create --by <经办> --reviewed-by <复核> --use`);
}
