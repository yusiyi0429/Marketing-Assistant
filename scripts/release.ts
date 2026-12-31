// 规则发布。
//   pnpm release:create --by <经办> --reviewed-by <复核> [--use]   检查工作目录里的本体、口径、函数和动作，存成一个发布；--use 接着切过去
//   pnpm release:use <发布号> [--as-of 2026-12-28]                 切换发布或基准日，回滚也用它，会重启 fuseki 和 ontop
//   pnpm release:list
import { parseArgs } from 'node:util';
import type { Client } from 'pg';
import { RELEASE_STATES } from '../src/api.ts';
import { connect } from '../src/db/client.ts';
import { activate, createRelease, currentRun } from '../src/engine/release.ts';
import { summaries } from '../src/platform/releases.ts';
import { Rejected } from '../src/rejected.ts';
import { RuleProblems } from '../src/rules/load.ts';
import { datasetAsOf } from '../src/synth/generate.ts';

const { values, positionals: [command, id] } = parseArgs({
  allowPositionals: true,
  options: {
    by: { type: 'string', default: '' },
    'reviewed-by': { type: 'string', default: '' },
    use: { type: 'boolean', default: false },
    'as-of': { type: 'string' },
  },
});

async function use(client: Client, releaseId: number): Promise<void> {
  const asOf = values['as-of'] ?? (await datasetAsOf(client));
  await activate(client, releaseId, asOf).catch((e: unknown) => {
    console.error('没有切换成功，生效的仍是原来的发布。进程要是停了，用 node scripts/stack.ts up 起回来');
    throw e;
  });
  console.log(`现在是发布 ${releaseId}，基准日 ${asOf}`);
  const { rows } = await client.query<{ later: number }>('SELECT count(*)::int AS later FROM contact WHERE contact_date > $1', [asOf]);
  if (rows[0]!.later > 0) console.log(`有 ${rows[0]!.later} 次触达的日期在这个基准日之后，近 30 天的频控也会把它们算进去`);
}

async function list(client: Client): Promise<void> {
  const { rows } = await client.query<{ release_id: number; content_hash: string; created_by: string | null; reviewed_by: string | null; created_at: Date }>(
    'SELECT release_id, content_hash, created_by, reviewed_by, created_at FROM app.rule_release ORDER BY release_id',
  );
  const current = await currentRun(client);
  const states = new Map((await summaries(client)).map((s) => [s.id, RELEASE_STATES[s.state]]));
  console.table(rows.map((r) => ({
    发布号: r.release_id, 内容哈希: r.content_hash.slice(0, 12), 时间: r.created_at.toLocaleString('zh-CN'), 经办: r.created_by, 复核: r.reviewed_by,
    状态: states.get(r.release_id), 生效: r.release_id === current?.releaseId ? `基准日 ${current.asOf}` : '',
  })));
}

const client = await connect();
try {
  if (command === 'create') {
    const release = await createRelease(client, { createdBy: values.by, reviewedBy: values['reviewed-by'] });
    console.log(release.isNew ? `存成了发布 ${release.id}` : `内容和发布 ${release.id} 相同，没有新建，经办和复核还是它原来的`);
    if (values.use) await use(client, release.id);
  } else if (command === 'use' && /^\d+$/.test(id ?? '')) {
    await use(client, Number(id));
  } else if (command === 'list') {
    await list(client);
  } else {
    console.error('用法：pnpm release:create --by <经办> --reviewed-by <复核> | release:use <发布号> | release:list');
    process.exitCode = 2;
  }
} catch (e) {
  if (e instanceof RuleProblems) console.error(`口径、函数和动作有 ${e.problems.length} 处问题：\n${e.message}`);
  else if (e instanceof Rejected) console.error(e.message);
  else throw e;
  process.exitCode = 1;
} finally {
  await client.end();
}
