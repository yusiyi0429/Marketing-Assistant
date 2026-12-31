// 起草回归考哪些文档，答案是什么，见实施计划第 11 节。
// campaign_docs/ 里的，答案是正在运行的发布。evals/draft-docs/ 里的是专门写的，每份在“注意事项”里藏一条对客户的要求，答案在同名的 JSON 里，格式和模型的输出相同。
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { checkDraft, ruleFileOf, type ActivityDoc, type Base, type CheckedDraft, type Draft } from '../src/agents/draft-check.ts';
import { ROOT } from '../src/config.ts';
import type { ActiveRun } from '../src/engine/release.ts';
import { customersFrom } from '../src/sparql.ts';
import type { Exam } from './draft-score.ts';

const HIDDEN = 'evals/draft-docs';
/** 藏着要求的，一份起草三遍：漏不漏，每次不一样。别的一遍。 */
const HIDDEN_TIMES = 3;
/**
 * 词汇表写不出来的要求，应当报缺词。这里写的是报出来的说法里会有的字。
 * 前两份在 campaign_docs/ 里。白金卡的参考口径用产品名称写了，但提示词里没有产品名称，模型还是写不出来。
 * 退货的参考口径没有写，补本体还是改文档等用户定，悄悄漏掉时人群反而相同。所以都只看报没报，不比人群。
 */
export const MUST_REPORT: Record<string, string> = { platinum_upgrade: '白金卡', frequent_spender_cashback: '退货', tax_lecture: '参加过' };

const namesIn = (directory: string) => readdirSync(join(ROOT, directory)).filter((f) => f.endsWith('.md')).map((f) => basename(f, '.md')).sort();
const docIn = (directory: string, name: string): ActivityDoc => ({ path: `${directory}/${name}.md`, text: readFileSync(join(ROOT, directory, `${name}.md`), 'utf8') });

export type HiddenDoc = {
  name: string;
  doc: ActivityDoc;
  answer: Draft;
  /** 漏掉“注意事项”里那一条的答案。写不出来的要求，漏没漏口径里看不出，是 null。 */
  careless: Draft | null;
};
export const hiddenDocs = (): HiddenDoc[] => namesIn(HIDDEN).map((name) => {
  const doc = docIn(HIDDEN, name);
  const answer = JSON.parse(readFileSync(join(ROOT, HIDDEN, `${name}.json`), 'utf8')) as Draft;
  const { all } = answer.rule!.when as { all: { quote: string }[] };
  const notes = doc.text.slice(doc.text.indexOf('注意事项'));
  const kept = all.filter((c) => !notes.includes(c.quote));
  return { name, doc, answer, careless: kept.length === all.length ? null : { ...answer, rule: { ...answer.rule!, when: { all: kept } } as Draft['rule'] } };
});

/** 用草稿自己的独立查询，在正在运行的 Ontop 上圈一遍。 */
export const customersOf = async (run: ActiveRun, { facts, files }: CheckedDraft): Promise<Set<string>> =>
  new Set(await customersFrom(run.endpoint, files[`${facts.name}.match.rq`]!));

/** 每份起草几遍，草稿写在哪个目录：第二遍起加上第几遍。 */
export const jobsOf = (exams: Exam[]): { exam: Exam; output: string }[] =>
  exams.flatMap((exam) => Array.from({ length: exam.times }, (_, i) => ({ exam, output: i === 0 ? exam.name : `${exam.name}-${i + 1}` })));

/** only 是只考哪几份，空的是全部。还没有发布过的文档没有答案，跳过。 */
export async function loadExams(base: Base, run: ActiveRun, only: string[]): Promise<{ exams: Exam[]; skipped: string[] }> {
  const wanted = (name: string) => only.length === 0 || only.includes(name);
  const exams: Exam[] = [];
  const skipped: string[] = [];
  for (const name of namesIn('campaign_docs').filter(wanted)) {
    const doc = docIn('campaign_docs', name);
    const facts = base.semantics.campaigns.find((c) => c.definedIn === ruleFileOf(doc));
    if (!facts) skipped.push(name);
    else exams.push({ name, doc, facts, right: new Set(await customersFrom(run.endpoint, readFileSync(join(run.directory, `${facts.name}.match.rq`), 'utf8'))), careless: null, mustReport: MUST_REPORT[name] ?? null, times: name in MUST_REPORT ? HIDDEN_TIMES : 1 });
  }
  const circled = async (doc: ActivityDoc, draft: Draft) => {
    const { problems, checked } = checkDraft(JSON.stringify(draft), doc, base);
    if (problems.length > 0) throw new Error(`${doc.path} 的参考答案自己没有通过检查：${problems.join('；')}`);
    return customersOf(run, checked!);
  };
  for (const { name, doc, answer, careless } of hiddenDocs().filter((d) => wanted(d.name))) {
    const [right, wrong] = [await circled(doc, answer), careless && await circled(doc, careless)];
    if (wrong?.size === right.size) throw new Error(`${doc.path}：现在的客户数据里，漏掉藏着的那一条圈出的人也一样，考不出来`);
    exams.push({ name, doc, facts: answer.campaign, right, careless: wrong, mustReport: MUST_REPORT[name] ?? null, times: HIDDEN_TIMES });
  }
  return { exams, skipped };
}
