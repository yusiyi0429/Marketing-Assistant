// 端口、路径、命名空间。这些约定见 docs/implementation-plan.md 第 3 节和第 6.2 节。
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const ONTOLOGY_DIR = join(ROOT, 'ontology');
export const PROMPTS_DIR = join(ROOT, 'prompts');
export const BUILD_DIR = join(ROOT, 'build');
export const LOCAL_DIR = join(ROOT, '.local');
export const TOOLS_DIR = join(LOCAL_DIR, 'tools');
export const RUN_DIR = join(LOCAL_DIR, 'run');
export const PG_DIR = join(LOCAL_DIR, 'pg');

export const FUSEKI_DIR = join(TOOLS_DIR, 'apache-jena-fuseki-6.4.0');
export const ONTOP_DIR = join(TOOLS_DIR, 'ontop-cli-5.5.0');
export const JDBC_DIR = join(TOOLS_DIR, 'jdbc');

export const PG = { host: '127.0.0.1', port: 55432, user: 'dev', database: 'postgres' };
export const FUSEKI_PORT = 33030;
export const ONTOP_PORT = 38080;
/** 检查还没有生效的本体时临时起的 Fuseki。 */
export const CHECK_FUSEKI_PORT = 33031;
/** 坐席用的 HTTP 服务和页面。 */
export const API_PORT = 8787;
export const WEB_PORT = 5173;
export const fusekiSparql = (port: number) => `http://127.0.0.1:${port}/ont/sparql`;
export const ontopSparql = (port: number) => `http://127.0.0.1:${port}/sparql`;
export const FUSEKI_SPARQL = fusekiSparql(FUSEKI_PORT);
export const ONTOP_SPARQL = ontopSparql(ONTOP_PORT);

/** 大模型的地址，起草和坐席助手默认用的模型。行内落地换成私有化部署时只改这里。密钥读环境变量 DEEPSEEK_API_KEY。 */
export const LLM_BASE_URL = 'https://api.deepseek.com';
export const DRAFT_MODEL = 'deepseek-flash';
export const ASSISTANT_MODEL = 'deepseek-flash';

/** 词汇的命名空间。口径文件里的名字就是它后面的那一段。 */
export const NS = 'https://example.org/bank-marketing#';
/** 实例 IRI 的前缀，后面接 <类>/<主键>。 */
export const DATA_NS = 'https://example.org/bank-marketing/';
