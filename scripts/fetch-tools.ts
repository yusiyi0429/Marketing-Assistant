// 下载 Fuseki、Ontop CLI、PostgreSQL JDBC 驱动到 .local/tools/，核对 SHA-256 后解压。已经就绪的跳过。
// 用法：pnpm tools:fetch
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FUSEKI_DIR, JDBC_DIR, ONTOP_DIR, TOOLS_DIR } from '../src/config.ts';

type Component = {
  file: string;
  sha256: string;
  /** 依次尝试。dlcdn 只留当前版本，旧版本要到 archive 取；校验值相同，从哪里下载都一样。 */
  urls: string[];
  /** 就绪后应当存在的目录。 */
  target: string;
  unpack: (archive: string, into: string) => void;
};

const COMPONENTS: Component[] = [
  {
    file: 'apache-jena-fuseki-6.4.0.tar.gz',
    sha256: '7841831a77a968f2862b2684cf85c8982309f559040d858ef094b95b334347b5',
    urls: [
      'https://dlcdn.apache.org/jena/binaries/apache-jena-fuseki-6.4.0.tar.gz',
      'https://archive.apache.org/dist/jena/binaries/apache-jena-fuseki-6.4.0.tar.gz',
    ],
    target: FUSEKI_DIR,
    unpack: (archive, into) => execFileSync('tar', ['-xzf', archive, '-C', into, '--strip-components', '1']),
  },
  {
    file: 'ontop-cli-5.5.0.zip',
    sha256: '430dff312e68e8ad41d26e6113160ca2365c28c4fe911926193000a33299458f',
    urls: ['https://github.com/ontop/ontop/releases/download/ontop-5.5.0/ontop-cli-5.5.0.zip'],
    target: ONTOP_DIR,
    unpack: (archive, into) => execFileSync('unzip', ['-q', archive, '-d', into]),
  },
  {
    file: 'postgresql-42.7.15.jar',
    sha256: '9776fca62dfc84f312d5c1aff9791f6f3cf56d518a8eca4a3a8dca7a95ef8881',
    urls: ['https://repo1.maven.org/maven2/org/postgresql/postgresql/42.7.15/postgresql-42.7.15.jar'],
    target: JDBC_DIR,
    unpack: (archive, into) => execFileSync('cp', [archive, into]),
  },
];

const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

async function download(c: Component): Promise<Uint8Array> {
  const failures: string[] = [];
  for (const url of c.urls) {
    const res = await fetch(url).catch((e: Error) => e);
    if (res instanceof Error || !res.ok) {
      failures.push(`${url}: ${res instanceof Error ? res.message : `HTTP ${res.status}`}`);
      continue;
    }
    const data = new Uint8Array(await res.arrayBuffer());
    const actual = sha256(data);
    // 校验值不对就停，不换下一个地址重试：内容被换过是要人看的事
    if (actual !== c.sha256) throw new Error(`${c.file} 校验值不符\n  应为 ${c.sha256}\n  实为 ${actual}\n  来自 ${url}`);
    return data;
  }
  throw new Error(`${c.file} 下载失败\n  ${failures.join('\n  ')}`);
}

const downloads = join(TOOLS_DIR, 'downloads');
await mkdir(downloads, { recursive: true });

for (const c of COMPONENTS) {
  if (existsSync(c.target)) {
    console.log(`已就绪  ${c.file}`);
    continue;
  }
  const archive = join(downloads, c.file);
  const cached = existsSync(archive) && sha256(await readFile(archive)) === c.sha256;
  if (!cached) {
    console.log(`下载    ${c.file}`);
    await writeFile(archive, await download(c));
  }
  // 先解到临时目录再改名，中途失败不会留下半套文件
  const staging = `${c.target}.partial`;
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true });
  c.unpack(archive, staging);
  await rename(staging, c.target);
  console.log(`校验通过  ${c.file}`);
}
