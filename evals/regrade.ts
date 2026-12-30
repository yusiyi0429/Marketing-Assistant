// 改了判分标准或者参考答案，拿存着的模型输出重新判一遍，结果和报告写回原来的目录。两次要用同一套标准判，才好比。不调用模型。
// 用法：pnpm eval:regrade [目录名 …]，不写就是起草和对话的全部
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { checkDraft } from '../src/agents/draft-check.ts';
import { CUT_SHORT, loadBase, type Attempt } from '../src/agents/draft.ts';
import { namesOf } from '../src/agents/exit-check.ts';
import { connect } from '../src/db/client.ts';
import { activeRun } from '../src/engine/release.ts';
import { listed } from '../src/inquiry/products.ts';
import { termsOf } from './chat-grade.ts';
import { judgeChat, type Recorded } from './chat-report.ts';
import { jobsOf, loadExams } from './draft-docs.ts';
import { judgeDrafts, type Drafted } from './draft-report.ts';
import { digest, load, pastRuns, printChecks, REPLIES, save, summarize, type Result } from './result.ts';

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;

const named = process.argv.slice(2).map((name) => basename(name));
const client = await connect();
try {
  const runs = [...pastRuns('draft'), ...pastRuns('chat')].filter((directory) => named.length === 0 || named.includes(basename(directory)));
  if (runs.length === 0) throw new Error('没有跑过的起草回归或对话回归');
  const [base, run] = [await loadBase(client), await activeRun(client)];
  const terms = termsOf(base.semantics, namesOf(base.semantics, (await listed(client, base.semantics)).map((p) => p.name)));
  const jobs = jobsOf((await loadExams(base, run, [])).exams);

  /** 判不了的，返回原因。 */
  const again = async (directory: string, old: Result): Promise<{ result: Result; report: string } | string> => {
    if (old.releaseId !== run.releaseId) return `它用的是发布 ${old.releaseId}，正在运行的是 ${run.releaseId}`;
    if (old.suite === 'chat') {
      const path = join(directory, REPLIES);
      return existsSync(path) ? judgeChat(readJson<Recorded>(path), terms) : '没有存下回复的原文';
    }
    if (old.asOf !== run.asOf) return `它的基准日是 ${old.asOf}，正在运行的是 ${run.asOf}`;
    const attemptsOf = (output: string) => join(directory, 'drafts', output, 'attempts.json');
    const done = jobs.filter(({ output }) => existsSync(attemptsOf(output)));
    const altered = old.cases.find((c) => c.input !== digest(jobs.find((j) => j.exam.name === c.name)?.exam.doc.text ?? ''));
    if (altered) return `文档 ${altered.name} 和当时的对不上`;
    return judgeDrafts(old, done.map(({ exam, output }): Drafted => ({
      exam, output, draft: { attempts: readJson<{ attempts: Attempt[] }>(attemptsOf(output)).attempts.map(({ content, problems, usage, ms }) => {
        const outcome = checkDraft(content, exam.doc, base);
        return { ...outcome, problems: [...problems.filter((p) => p === CUT_SHORT), ...outcome.problems], content, usage, ms };
      }) },
    })), [], run);
  };

  for (const directory of runs) {
    const old = load(directory);
    const judged = await again(directory, old).catch((e: unknown) => (e as Error).message);
    if (typeof judged === 'string') {
      console.log(`${basename(directory)} 跳过：${judged}`);
      continue;
    }
    console.log(save(directory, judged.result, judged.report));
    printChecks(judged.result, summarize(old.cases));
  }
} finally {
  await client.end();
}
