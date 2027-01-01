// 起停 PostgreSQL、Fuseki、Ontop。PostgreSQL 交给 pg_ctl；两个 Java 进程自己记 pid，在别的容器里的请那边的看护起停。
// 端口、目录、启动参数的约定见 docs/implementation-plan.md 第 3 节。
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect as connectTcp } from 'node:net';
import { basename, join } from 'node:path';
import {
  BUILD_DIR, CHECK_FUSEKI_PORT, FUSEKI_DIR, FUSEKI_HOST, FUSEKI_PORT, fusekiSparql, JDBC_DIR, KEEPERS, LISTEN_HOST, ONTOP_DIR, ONTOP_HOST, ONTOP_PORT, ontopSparql,
  PG, PG_DIR, RUN_DIR, TOOLS_DIR,
} from '../config.ts';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const portInUse = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = connectTcp({ host: '127.0.0.1', port });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });

/** 日志的末尾。Java 的调用栈有几十行，去掉才看得到出错的原因。 */
const tail = (path: string, lines = 15) =>
  readFileSync(path, 'utf8').trimEnd().split('\n').filter((line) => !/^\s+(at |\.\.\. \d+ more)/.test(line)).slice(-lines).join('\n');

// ---------- PostgreSQL ----------

const PG_DATA = join(PG_DIR, 'data');
const PG_SOCKET = join(PG_DIR, 'sock');
const PG_LOG = join(PG_DIR, 'postgres.log');

export function postgresRunning(): boolean {
  if (!existsSync(PG_DATA)) return false;
  try {
    execFileSync('pg_ctl', ['status', '-D', PG_DATA], { stdio: 'ignore' });
    return true;
  } catch (e) {
    if ((e as { status?: number }).status === 3) return false; // pg_ctl 约定：3 表示没有在运行
    throw e;
  }
}

/** 已经在运行就返回 false。 */
export async function startPostgres(): Promise<boolean> {
  if (postgresRunning()) return false;
  if (await portInUse(PG.port)) throw new Error(`端口 ${PG.port} 被别的进程占着，PostgreSQL 没有启动`);
  mkdirSync(PG_SOCKET, { recursive: true });
  if (!existsSync(PG_DATA)) {
    // 只放合成数据、只监听回环地址，所以用信任认证
    execFileSync('initdb', ['-D', PG_DATA, '-U', PG.user, '--auth=trust', '-E', 'UTF8', '--no-locale'], { stdio: 'ignore' });
  }
  const settings = [
    `listen_addresses=${PG.host}`, `port=${PG.port}`, `unix_socket_directories='${PG_SOCKET}'`,
    'shared_buffers=1GB', 'work_mem=64MB',
  ];
  try {
    execFileSync('pg_ctl', ['start', '-w', '-D', PG_DATA, '-l', PG_LOG, '-o', settings.map((s) => `-c ${s}`).join(' ')], { stdio: 'ignore' });
  } catch {
    throw new Error(`PostgreSQL 没有启动成功，日志 ${PG_LOG} 的末尾：\n${tail(PG_LOG)}`);
  }
  return true;
}

export function stopPostgres(): void {
  if (postgresRunning()) execFileSync('pg_ctl', ['stop', '-w', '-m', 'fast', '-D', PG_DATA], { stdio: 'ignore' });
}

// ---------- Fuseki 和 Ontop ----------

/** 名字决定日志、pid 文件和启动目录。写了 keeper 的在别的容器里，由那边的看护起停。 */
export type JavaService = { name: string; host: string; port: number; probe: string; endpoint: string; keeper: string | undefined };

export const serviceOn = {
  fuseki: (name: string, port: number, keeper?: string): JavaService =>
    ({ name, host: FUSEKI_HOST, port, probe: `http://${FUSEKI_HOST}:${port}/$/ping`, endpoint: fusekiSparql(port), keeper }),
  ontop: (name: string, port: number, keeper?: string): JavaService =>
    ({ name, host: ONTOP_HOST, port, probe: `http://${ONTOP_HOST}:${port}/`, endpoint: ontopSparql(port), keeper }),
};

/** 一套进程，和它们用的文件。测试另起一套，和开发用的互不影响。 */
export type Stack = {
  fuseki: JavaService;
  ontop: JavaService;
  /** 检查还没有生效的本体时临时起的 Fuseki。 */
  checker: JavaService;
  /** 在命令行里存发布时，试跑新口径临时起的 Ontop。 */
  trial: JavaService;
  /** 发布展开到哪个目录下。 */
  releases: string;
};

export function stackOn(suffix: string, ports: Record<'fuseki' | 'ontop' | 'checker' | 'trial', number>, releases: string, keepers = KEEPERS): Stack {
  return {
    fuseki: serviceOn.fuseki(`fuseki${suffix}`, ports.fuseki, keepers.fuseki),
    ontop: serviceOn.ontop(`ontop${suffix}`, ports.ontop, keepers.ontop),
    checker: serviceOn.fuseki(`fuseki-check${suffix}`, ports.checker, keepers.fuseki),
    trial: serviceOn.ontop(`ontop-trial${suffix}`, ports.trial, keepers.ontop),
    releases,
  };
}
export const devStack = stackOn('', { fuseki: FUSEKI_PORT, ontop: ONTOP_PORT, checker: CHECK_FUSEKI_PORT, trial: 38110 }, join(BUILD_DIR, 'releases'));

const pidFile = (s: JavaService) => join(RUN_DIR, `${s.name}.pid`);
const logFile = (s: JavaService) => join(RUN_DIR, `${s.name}.log`);
export const logTail = (s: JavaService) => `日志 ${logFile(s)} 的末尾：\n${tail(logFile(s))}`;

/** 在运行就返回 pid。pid 可能已经被系统分给了别的进程，所以还要看命令行里有没有本项目的组件目录。 */
export function runningPid(service: JavaService): number | null {
  if (!existsSync(pidFile(service))) return null;
  const pid = Number(readFileSync(pidFile(service), 'utf8'));
  try {
    const command = execFileSync('ps', ['-ww', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
    return command.includes(TOOLS_DIR) ? pid : null;
  } catch {
    return null; // ps 找不到这个 pid 时退出码非零
  }
}

const probe = (service: JavaService) => fetch(service.probe).then((res) => res.ok, () => false);

export const isUp = async (service: JavaService): Promise<boolean> =>
  (service.keeper !== undefined || runningPid(service) !== null) && (await probe(service));

/** 起一个引擎要的文件，文件名到全文。Ontop 还要知道连哪个库。 */
export type Order = { files: Record<string, string>; database?: string };

/** 请别的容器里的看护起停，见 keeper.ts。那个容器可能刚起来还没开始听，或者正好在重启，连不上就再试，最多 15 秒。 */
async function ask(service: JavaService, action: 'start' | 'stop', order?: Order): Promise<void> {
  const body = JSON.stringify({ name: service.name, port: service.port, ...order });
  for (const deadline = performance.now() + 15_000; ; await sleep(200)) {
    try {
      const res = await fetch(`${service.keeper}/${action}`, { method: 'POST', body });
      if (res.ok) return;
      throw new Error(await res.text());
    } catch (e) {
      if (!(e instanceof TypeError)) throw e; // fetch 连不上时抛的是 TypeError
      if (performance.now() > deadline) throw new Error(`连不上 ${service.name} 的看护 ${service.keeper}`, { cause: e });
    }
  }
}
const contentsOf = (paths: string[]) => Object.fromEntries(paths.map((path) => [basename(path), readFileSync(path, 'utf8')]));

/**
 * 等探活最多多久。CPU 少的机器上 Ontop 起得慢：1 核约 7 秒，0.5 核约 25 秒，0.25 核 75 秒还没有起来。
 * 不能再长：看护正在起的时候又收到新的，回话前要等两次，Node 的 fetch 等回话最多 300 秒。
 */
const START_LIMIT_SECONDS = 120;

/** 停掉原来的，换上新的，等到探活通过。 */
async function startJava(service: JavaService, args: string[], env: Record<string, string> = {}): Promise<void> {
  if (!existsSync(TOOLS_DIR)) throw new Error('组件还没有下载，先运行 pnpm tools:fetch');
  await stopJava(service);
  if (await portInUse(service.port)) throw new Error(`端口 ${service.port} 被别的进程占着，${service.name} 没有启动`);
  const cwd = join(RUN_DIR, service.name); // Fuseki 会在启动目录下建一个 run/
  mkdirSync(cwd, { recursive: true });
  const log = openSync(logFile(service), 'w');
  const started = performance.now();
  const child = spawn('java', args, { cwd, detached: true, stdio: ['ignore', log, log], env: { ...process.env, ...env } });
  let failure: string | null = null;
  child.once('error', (e) => { failure = e.message; });
  child.once('exit', (code) => { failure = `进程退出，退出码 ${code}`; });
  child.unref();
  if (child.pid !== undefined) writeFileSync(pidFile(service), String(child.pid));

  while (!(await probe(service))) {
    const isLate = failure === null && performance.now() - started > START_LIMIT_SECONDS * 1_000;
    if (isLate) failure = `${START_LIMIT_SECONDS} 秒内没有探活通过`;
    if (failure !== null) {
      const error = new Error(`${service.name} 没有启动成功：${failure}\n${logTail(service)}`);
      if (isLate) await stopJava(service); // 不停掉，等着再试的时候它还在占 CPU
      throw error;
    }
    await sleep(100);
  }
}

export const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export async function stopJava(service: JavaService): Promise<void> {
  if (service.keeper) return ask(service, 'stop');
  const pid = runningPid(service);
  if (pid !== null) {
    process.kill(pid, 'SIGTERM');
    // 不能拿 runningPid 判断停没停：进程退出途中 ps 已经看不到命令行，端口却还没有放开
    for (let waited = 0; alive(pid) || (await portInUse(service.port)); waited += 100) {
      if (waited === 10_000 && alive(pid)) process.kill(pid, 'SIGKILL');
      if (waited > 15_000) throw new Error(`${service.name} 停不下来，pid ${pid}，端口 ${service.port}`);
      await sleep(100);
    }
  }
  rmSync(pidFile(service), { force: true });
}

/** 已经在运行的会换成新的，startOntop 也是。 */
export async function startFuseki(service: JavaService, ontologyDir: string): Promise<void> {
  const files = ['bank.ttl', 'campaigns.ttl', 'mapping.ttl', 'shapes.ttl'].map((f) => join(ontologyDir, f));
  if (service.keeper) return ask(service, 'start', { files: contentsOf(files) });
  return startJava(service, [
    '-Xmx512m', '-jar', join(FUSEKI_DIR, 'fuseki-server.jar'), ...files.map((f) => `--file=${f}`),
    ...(LISTEN_HOST === '127.0.0.1' ? ['--localhost'] : []), `--port=${service.port}`, '--ping', '/ont',
  ]);
}

/**
 * Ontop 记住多少条改写过的查询，满了丢最久没用的。默认 1,000 条，一位经理的首页就有 20 条，只够 48 位，再开别人的就要重新改写。
 * 200 位经理的首页和名单共 4,600 条，剩下的给逐个客户的证据。一条约 29 KB，装满约 290 MB。
 */
const QUERY_CACHE_SIZE = 10_000;

/** generatedDir 里要有 rules.toml。拼好的本体也写在那里：Ontop 的 -t 只收一个文件。 */
export async function startOntop(service: JavaService, ontologyDir: string, generatedDir: string, database = PG.database): Promise<void> {
  const terms = ['bank.ttl', 'campaigns.ttl'].map((f) => join(ontologyDir, f));
  const [mapping, rules] = [join(ontologyDir, 'mapping.ttl'), join(generatedDir, 'rules.toml')];
  if (service.keeper) return ask(service, 'start', { files: contentsOf([...terms, mapping, rules]), database });
  const ontology = join(generatedDir, 'ontology.ttl');
  const properties = join(RUN_DIR, `${service.name}.properties`);
  const constraints = join(generatedDir, 'constraints.txt');
  mkdirSync(RUN_DIR, { recursive: true });
  writeFileSync(ontology, terms.map((path) => readFileSync(path, 'utf8')).join('\n'));
  // 视图没有主键，Ontop 看不出哪一列唯一，一条记录的几个属性会各查一遍再自己连自己。库里没有这个视图时，它不理会这一行
  writeFileSync(constraints, 'last_answer:feedback_id\n');
  writeFileSync(properties, [
    // autosave：一条查询在数据库里报错时，只回滚这一条。不加的话，那条连接带着中止的事务回到连接池，后面轮到它的查询都会失败
    // ApplicationName：在 pg_stat_activity 里认得出是哪个 Ontop 的查询，试跑超时的要照它去停（src/quality/speed.ts）
    `jdbc.url=jdbc:postgresql://${PG.host}:${PG.port}/${database}?autosave=always&ApplicationName=${service.name}`,
    'jdbc.driver=org.postgresql.Driver',
    `jdbc.user=${PG.user}`,
    `jdbc.password=${PG.password ?? ''}`,
    `ontop.cache.query.size=${QUERY_CACHE_SIZE}`,
  ].join('\n') + '\n', { mode: 0o600 });
  return startJava(service, [
    '-Xmx1g', '-Dfile.encoding=UTF-8',
    `-Dlogback.configurationFile=${join(ONTOP_DIR, 'log/logback.xml')}`, `-Dlogging.config=${join(ONTOP_DIR, 'log/logback.xml')}`,
    `-Dserver.address=${LISTEN_HOST}`,
    '-cp', `${ONTOP_DIR}/lib/*:${JDBC_DIR}/*`, 'it.unibz.inf.ontop.cli.Ontop', 'endpoint',
    '-t', ontology, '-m', mapping, '-p', properties, '--constraint', constraints, '--sparql-rules', rules, '--port', String(service.port),
  ], { ONTOP_LOG_LEVEL: 'info' });
}
