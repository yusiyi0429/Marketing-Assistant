// 引擎容器里的看护。应用起停不了别的容器里的进程，就把发布的文件发过来，由看护起停 Fuseki 或 Ontop。约定见实施计划第 3.5 节。
// 主引擎要一直开着：它自己退出了，或者容器重启、换了新的，看护用上一次收到的文件把它起回来，不用等应用。
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { basename, join } from 'node:path';
import { json } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';
import { KEEPER_DIR, KEEPER_PORT, LISTEN_HOST, RUN_DIR } from '../config.ts';
import { alive, isUp, logTail, runningPid, serviceOn, startFuseki, startOntop, stopJava, type JavaService, type Order } from './processes.ts';

type Request = Order & { name: string; port: number };

/** main 是主引擎的名字。别的名字都是临时起的：检查新本体，重放别的发布。 */
export async function startKeeper(kind: 'fuseki' | 'ontop', main: string = kind, listenOn = KEEPER_PORT): Promise<Server> {
  const last = join(KEEPER_DIR, `${main}.json`);
  /** 主引擎该不该开着：收到过文件就该开着，应用让它停了就不该。 */
  let wanted = existsSync(last);
  let running: { service: JavaService; pid: number } | null = null;

  /** 一次只做一件：看护正在把主引擎起回来时，应用可能正好发来新的。 */
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = (work: () => Promise<void>): Promise<void> => {
    const done = queue.then(work);
    queue = done.catch(() => {});
    return done;
  };

  async function start({ name, port, files, database }: Request) {
    const directory = join(RUN_DIR, name, 'files');
    rmSync(directory, { recursive: true, force: true });
    mkdirSync(directory, { recursive: true });
    for (const [file, content] of Object.entries(files)) writeFileSync(join(directory, basename(file)), content);
    const service = serviceOn[kind](name, port);
    await (kind === 'fuseki' ? startFuseki(service, directory) : startOntop(service, directory, directory, database));
    return { service, pid: runningPid(service)! };
  }

  /** 应用发来的。主引擎没有换成时不改记录，之后起回来的还是原来的。 */
  async function handle(action: '/start' | '/stop', request: Request): Promise<void> {
    if (!/^[\w-]+$/.test(request.name)) throw new Error(`引擎的名字不对：${request.name}`); // 它会拼进路径
    const isMain = request.name === main;
    if (isMain) running = null;
    if (action === '/stop') {
      if (isMain) wanted = false;
      return stopJava(serviceOn[kind](request.name, request.port));
    }
    const started = await start(request);
    if (!isMain) return;
    mkdirSync(KEEPER_DIR, { recursive: true });
    writeFileSync(`${last}.new`, JSON.stringify(request));
    renameSync(`${last}.new`, last); // 改名是一下子的事，不会留下写了一半的
    [running, wanted] = [started, true];
  }

  const server = createServer(async (req, res) => {
    const reply = (status: number, text = '') => res.writeHead(status).end(text);
    try {
      // 还没有收到过文件也算正常：在等应用
      if (req.url === '/healthz') return reply((running ? await isUp(running.service) : !wanted) ? 200 : 503);
      const action = req.url;
      if (req.method !== 'POST' || (action !== '/start' && action !== '/stop')) return reply(404);
      const request = (await json(req)) as Request;
      await inTurn(() => handle(action, request));
      reply(200);
    } catch (e) {
      reply(500, (e as Error).message);
    }
  });

  async function watch(): Promise<void> {
    while (server.listening) {
      try {
        await inTurn(async () => {
          if (!wanted || (running && alive(running.pid))) return;
          if (running) console.error(`${main} 自己退出了。${logTail(running.service)}`);
          running = null;
          running = await start(JSON.parse(readFileSync(last, 'utf8')) as Request);
          console.log(`${main} 用上一次的文件起来了`);
        });
        await sleep(1_000);
      } catch (e) {
        console.error(`${(e as Error).message}\n过 5 秒再试`); // 多半是数据库还没有好
        await sleep(5_000);
      }
    }
  }

  server.listen(listenOn, LISTEN_HOST);
  await once(server, 'listening');
  void watch();
  return server;
}
