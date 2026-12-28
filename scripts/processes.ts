// 起停 PostgreSQL、Fuseki、Ontop。PostgreSQL 交给 pg_ctl；两个 Java 进程自己记 pid。
// 端口、目录、启动参数的约定见 docs/implementation-plan.md 第 3 节。
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect as connectTcp } from 'node:net';
import { join } from 'node:path';
import {
  BUILD_DIR, FUSEKI_DIR, FUSEKI_PORT, JDBC_DIR, ONTOLOGY_DIR, ONTOP_DIR, ONTOP_PORT, PG, PG_DIR, RUN_DIR, TOOLS_DIR,
} from '../src/config.ts';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const portInUse = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = connectTcp({ host: '127.0.0.1', port });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });

const tail = (path: string, lines = 15) => readFileSync(path, 'utf8').trimEnd().split('\n').slice(-lines).join('\n');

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

export async function startPostgres(): Promise<void> {
  if (postgresRunning()) return;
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
}

export function stopPostgres(): void {
  if (postgresRunning()) execFileSync('pg_ctl', ['stop', '-w', '-m', 'fast', '-D', PG_DATA], { stdio: 'ignore' });
}

// ---------- Fuseki 和 Ontop ----------

export type JavaService = { name: string; port: number; probe: string; cwd: string; args: string[]; env?: Record<string, string> };

export const fuseki: JavaService = {
  name: 'fuseki',
  port: FUSEKI_PORT,
  probe: `http://127.0.0.1:${FUSEKI_PORT}/$/ping`,
  cwd: join(RUN_DIR, 'fuseki'), // 它会在启动目录下建一个 run/
  args: [
    '-Xmx512m', '-jar', join(FUSEKI_DIR, 'fuseki-server.jar'),
    ...['bank.ttl', 'campaigns.ttl', 'mapping.ttl', 'shapes.ttl'].map((f) => `--file=${join(ONTOLOGY_DIR, f)}`),
    '--localhost', `--port=${FUSEKI_PORT}`, '--ping', '/ont',
  ],
};

const ONTOP_ONTOLOGY = join(BUILD_DIR, 'ontology.ttl');
const ONTOP_PROPERTIES = join(RUN_DIR, 'ontop.properties');

export const ontop: JavaService = {
  name: 'ontop',
  port: ONTOP_PORT,
  probe: `http://127.0.0.1:${ONTOP_PORT}/`,
  cwd: join(RUN_DIR, 'ontop'),
  args: [
    '-Xmx1g', '-Dfile.encoding=UTF-8',
    `-Dlogback.configurationFile=${join(ONTOP_DIR, 'log/logback.xml')}`, `-Dlogging.config=${join(ONTOP_DIR, 'log/logback.xml')}`,
    '-Dserver.address=127.0.0.1',
    '-cp', `${ONTOP_DIR}/lib/*:${JDBC_DIR}/*`, 'it.unibz.inf.ontop.cli.Ontop', 'endpoint',
    '-t', ONTOP_ONTOLOGY, '-m', join(ONTOLOGY_DIR, 'mapping.ttl'), '-p', ONTOP_PROPERTIES, '--port', String(ONTOP_PORT),
  ],
  env: { ONTOP_LOG_LEVEL: 'info' },
};

const pidFile = (s: JavaService) => join(RUN_DIR, `${s.name}.pid`);
const logFile = (s: JavaService) => join(RUN_DIR, `${s.name}.log`);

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

export const probe = (service: JavaService) =>
  fetch(service.probe).then((res) => res.ok, () => false);

/** 启动并等到探活通过，返回用了多少毫秒。已经在运行就什么都不做，返回 null。 */
export async function startJava(service: JavaService): Promise<number | null> {
  if (runningPid(service) !== null) return null;
  if (!existsSync(TOOLS_DIR)) throw new Error('组件还没有下载，先运行 pnpm tools:fetch');
  if (await portInUse(service.port)) throw new Error(`端口 ${service.port} 被别的进程占着，${service.name} 没有启动`);
  mkdirSync(service.cwd, { recursive: true });
  const log = openSync(logFile(service), 'w');
  const started = performance.now();
  const child = spawn('java', service.args, {
    cwd: service.cwd, detached: true, stdio: ['ignore', log, log], env: { ...process.env, ...service.env },
  });
  let failure: string | null = null;
  child.once('error', (e) => { failure = e.message; });
  child.once('exit', (code) => { failure = `进程退出，退出码 ${code}`; });
  child.unref();
  if (child.pid !== undefined) writeFileSync(pidFile(service), String(child.pid));

  while (!(await probe(service))) {
    if (failure === null && performance.now() - started > 60_000) failure = '60 秒内没有探活通过';
    if (failure !== null) throw new Error(`${service.name} 没有启动成功：${failure}\n日志 ${logFile(service)} 的末尾：\n${tail(logFile(service))}`);
    await sleep(100);
  }
  return Math.round(performance.now() - started);
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export async function stopJava(service: JavaService): Promise<void> {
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

/** Ontop 的 -t 只收一个文件，启动前把概念和活动两个文件拼起来。连接参数也写成文件。 */
export function startOntop(): Promise<number | null> {
  mkdirSync(BUILD_DIR, { recursive: true });
  mkdirSync(RUN_DIR, { recursive: true });
  writeFileSync(ONTOP_ONTOLOGY, ['bank.ttl', 'campaigns.ttl'].map((f) => readFileSync(join(ONTOLOGY_DIR, f), 'utf8')).join('\n'));
  writeFileSync(ONTOP_PROPERTIES, [
    `jdbc.url=jdbc:postgresql://${PG.host}:${PG.port}/${PG.database}`,
    'jdbc.driver=org.postgresql.Driver',
    `jdbc.user=${PG.user}`,
    'jdbc.password=',
  ].join('\n') + '\n');
  return startJava(ontop);
}
