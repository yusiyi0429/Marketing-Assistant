// 端口、路径、命名空间。这些约定见 docs/implementation-plan.md 第 3 节和第 6.2 节。
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const ONTOLOGY_DIR = join(ROOT, 'ontology');
export const PROMPTS_DIR = join(ROOT, 'prompts');
export const BUILD_DIR = join(ROOT, 'build');
/** 打包好的页面，pnpm build:web 写在这里。 */
export const WEB_DIST = join(BUILD_DIR, 'web');
export const LOCAL_DIR = join(ROOT, '.local');
export const TOOLS_DIR = join(LOCAL_DIR, 'tools');
export const RUN_DIR = join(LOCAL_DIR, 'run');
/** 引擎容器里的看护记着上一次收到的文件，见 src/engine/keeper.ts。 */
export const KEEPER_DIR = join(LOCAL_DIR, 'keeper');
export const PG_DIR = join(LOCAL_DIR, 'pg');

export const FUSEKI_DIR = join(TOOLS_DIR, 'apache-jena-fuseki-6.4.0');
export const ONTOP_DIR = join(TOOLS_DIR, 'ontop-cli-5.5.0');
export const JDBC_DIR = join(TOOLS_DIR, 'jdbc');

/**
 * 数据库。默认是 pnpm stack:up 在本机起的开发库，没有口令。
 * 环境变量里写了 DB_HOST，就连那里现成的，不自己起；容器里用的是这一种，见 compose.yaml。
 */
export const PG_EXTERNAL = process.env.DB_HOST !== undefined;
export const PG = {
  host: process.env.DB_HOST ?? '127.0.0.1',
  port: Number(process.env.DB_PORT ?? 55432),
  user: 'dev',
  database: 'postgres',
  password: process.env.DB_PASSWORD,
};
export const FUSEKI_PORT = 33030;
export const ONTOP_PORT = 38080;
/** 检查还没有生效的本体时临时起的 Fuseki。 */
export const CHECK_FUSEKI_PORT = 33031;
/**
 * 两个引擎和数据库一样：默认在本机自己起，环境变量里写了 FUSEKI_HOST、ONTOP_HOST，就用那两个容器里的。
 * 别的容器里的进程自己起停不了，要请那边的看护来做，见 src/engine/keeper.ts。
 */
export const FUSEKI_HOST = process.env.FUSEKI_HOST ?? '127.0.0.1';
export const ONTOP_HOST = process.env.ONTOP_HOST ?? '127.0.0.1';
export const KEEPER_PORT = 33000;
const keeperAt = (host: string | undefined) => (host === undefined ? undefined : `http://${host}:${KEEPER_PORT}`);
export const KEEPERS = { fuseki: keeperAt(process.env.FUSEKI_HOST), ontop: keeperAt(process.env.ONTOP_HOST) };

/** 自己起的服务听哪个地址。都没有登录，默认只听本机；容器里要听全部地址，谁能连由映射端口那一头管。 */
export const LISTEN_HOST = process.env.LISTEN_HOST ?? '127.0.0.1';
/** 客户经理用的 HTTP 服务和页面。 */
export const API_PORT = 8787;
export const WEB_PORT = 5173;
export const fusekiSparql = (port: number) => `http://${FUSEKI_HOST}:${port}/ont/sparql`;
export const ontopSparql = (port: number) => `http://${ONTOP_HOST}:${port}/sparql`;
export const FUSEKI_SPARQL = fusekiSparql(FUSEKI_PORT);
export const ONTOP_SPARQL = ontopSparql(ONTOP_PORT);

/** 大模型的地址，起草和客户经理助手默认用的模型。行内落地换成私有化部署时只改这里。密钥读环境变量 DEEPSEEK_API_KEY。 */
export const LLM_BASE_URL = 'https://api.deepseek.com';
export const DRAFT_MODEL = 'deepseek-flash';
export const ASSISTANT_MODEL = 'deepseek-flash';
/** 服务每天最多花多少美元，不写就不限。放到服务器上时由 compose.server.yaml 写。 */
export const LLM_DAILY_USD = process.env.LLM_DAILY_USD === undefined ? undefined : dollars(process.env.LLM_DAILY_USD);
function dollars(text: string): number {
  if (!/^\d+(\.\d+)?$/.test(text)) throw new Error(`LLM_DAILY_USD 要写成美元数，例如 0.5，现在是“${text}”`);
  return Number(text);
}

/** 词汇的命名空间。口径文件里的名字就是它后面的那一段。 */
export const NS = 'https://example.org/bank-marketing#';
/** 实例 IRI 的前缀，后面接 <类>/<主键>。 */
export const DATA_NS = 'https://example.org/bank-marketing/';
