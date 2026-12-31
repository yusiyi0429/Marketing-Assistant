// 客户经理用的 HTTP 服务，要先 pnpm stack:up。用法：pnpm dev:api，连页面一起起是 pnpm dev
import { existsSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { logger } from 'hono/logger';
import { assistant } from '../src/agents/assistant.ts';
import { API_PORT, LISTEN_HOST, LLM_DAILY_USD, WEB_DIST } from '../src/config.ts';
import { connect, createAppTables, openPool } from '../src/db/client.ts';
import { recordCall, spentToday } from '../src/llm/calls.ts';
import { deepseek } from '../src/llm/client.ts';
import { dailyLimited } from '../src/llm/limit.ts';
import { createApp } from '../src/server/app.ts';
import { toolbox } from '../src/tools/tools.ts';

// 换了新版代码、进程没有重启过的，表还是旧的
const client = await connect();
await createAppTables(client).finally(() => client.end());

const pool = openPool();
const unlimited = deepseek(recordCall(pool)); // 没有密钥就在这里停下，不等到第一次谈话
const llm = LLM_DAILY_USD === undefined ? unlimited : dailyLimited(unlimited, LLM_DAILY_USD, () => spentToday(pool));
const tools = toolbox(pool);
const api = createApp(pool, tools, assistant(pool, tools, llm));
const app = new Hono().use(logger());
// 打包过页面就一起提供；开发时页面由 Vite 提供
if (existsSync(WEB_DIST)) app.use(serveStatic({ root: WEB_DIST, rewriteRequestPath: (path) => path.replace(/^\/ontology\/?$/, '/ontology.html') }));
app.all('*', (c) => api.fetch(c.req.raw));

const server = serve({ fetch: app.fetch, hostname: LISTEN_HOST, port: API_PORT }, () => console.log(`接口在 http://${LISTEN_HOST}:${API_PORT}`));
// 正在答的先答完。按一次 Ctrl+C 会来两个信号，终端发一个，node --watch 再转一个，只认第一个。
// 用 pnpm dev 连页面一起起的时候，页面先停，pnpm 最多再等 1 秒
let stopping = false;
const stop = () => {
  if (!stopping) server.close(() => void pool.end());
  stopping = true;
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
