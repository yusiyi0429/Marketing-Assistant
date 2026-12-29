// 坐席用的 HTTP 服务，要先 pnpm stack:up。用法：pnpm dev:api，连页面一起起是 pnpm dev
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { logger } from 'hono/logger';
import { assistant } from '../src/agents/assistant.ts';
import { API_PORT } from '../src/config.ts';
import { openPool } from '../src/db/client.ts';
import { recordCall } from '../src/llm/calls.ts';
import { deepseek } from '../src/llm/client.ts';
import { createApp } from '../src/server/app.ts';
import { toolbox } from '../src/tools/tools.ts';

const pool = openPool();
const llm = deepseek(recordCall(pool)); // 没有密钥就在这里停下，不等到第一通来电
const tools = toolbox(pool);
const api = createApp(pool, tools, assistant(pool, tools, llm));
const app = new Hono().use(logger()).all('*', (c) => api.fetch(c.req.raw));

const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: API_PORT }, () => console.log(`接口在 http://127.0.0.1:${API_PORT}`));
// 正在答的先答完。按一次 Ctrl+C 会来两个信号，终端发一个，node --watch 再转一个，只认第一个。
// 用 pnpm dev 连页面一起起的时候，页面先停，pnpm 最多再等 1 秒
let stopping = false;
const stop = () => {
  if (!stopping) server.close(() => void pool.end());
  stopping = true;
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
