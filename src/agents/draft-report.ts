// 评审报告：文档原句、条件、中文回读逐条对照，加上活动事实、影响预览、规则体检、缺词和黄金用例。
// 回读由程序从口径生成，评审人看到的就是将要执行的内容。见实施计划第 11 节第 5 步。
import { basename, relative } from 'node:path';
import { ROOT } from '../config.ts';
import type { Preview } from '../engine/preview.ts';
import type { Status } from '../engine/evidence.ts';
import { showCost, sumCost } from '../llm/price.ts';
import { notesIn } from '../outreach/guide.ts';
import { hasSection } from '../quality/docs.ts';
import { aggregatesIn, collapse } from '../rules/functions.ts';
import { FINDING_TEXT } from '../rules/health.ts';
import { formatNumber } from '../rules/readback.ts';
import type { Condition } from '../rules/schema.ts';
import { oneLine } from '../rules/write.ts';
import { quotesOf, ruleFileOf, type ActivityDoc, type Base, type CheckedDraft, type Draft } from './draft-check.ts';
import { quoteBlock } from './draft-prompt.ts';
import type { DraftRun } from './draft.ts';

const STATUS = { ready: '通过检查，可以评审', missing_terms: '有缺词，等本体变更定下来', needs_human: '没有通过检查，需人工处理' } as const;
const MARK: Record<Status, string> = { met: '✓', not_met: '✗', no_data: '缺数据' };
const EXPECT: Record<Draft['golden_cases'][number]['expect'], string> = { suitable: '适合', ineligible: '资格不满足', blocked: '被策略挡掉' };

const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
const table = (head: string[], rows: string[][]) => [head, head.map(() => '---'), ...rows].map((row) => `| ${row.map(cell).join(' | ')} |`).join('\n');
const list = (items: string[]) => items.map((i) => `- ${i}`).join('\n');
const people = (n: number) => `${formatNumber(n)} 人`;

export function reviewReport(run: DraftRun, base: Base, preview: Preview | null, drafts: string): string {
  const last = run.attempts.at(-1)!;
  const { draft, checked, problems } = last;
  const title = checked ? `${checked.facts.label}（${checked.facts.name}）` : (draft?.campaign.label ?? basename(run.doc.path, '.md'));
  const cost = showCost(sumCost(run.attempts.map((a) => a.usage.costUsd)));
  const seconds = run.attempts.reduce((sum, a) => sum + a.ms, 0) / 1000;

  const sections: (string | null)[] = [
    `# ${title}：口径评审`,
    list([
      `结果：**${STATUS[run.status]}**`,
      `文档：${run.doc.path}`,
      `起草：${run.model}，调了 ${run.attempts.length} 次，${seconds.toFixed(1)} 秒，${cost}`,
      `依据：发布 ${base.releaseId}，基准日 ${base.asOf}`,
    ]),
    problems.length > 0 ? `## 没有通过的检查\n\n${list(problems)}\n\n每次调用的输出和问题在 ${relative(ROOT, drafts)}/attempts.json。` : null,
    checked ? conditions(checked, base) : null,
    draft ? facts(draft, base, run.doc) : null,
    draft ? original(run.doc, draft) : null,
    `## “打之前”略去的注意事项\n\n${skipped(run.doc)}`,
    preview ? impact(preview) : null,
    checked && preview ? `## 规则体检\n\n${health(checked, preview, base)}` : null,
    draft && draft.missing_terms.length > 0
      ? `## 缺词清单\n\n有缺词时不做预览，也不写口径文件。逐条定：改本体，补上这个词，发布之后重新起草；或者改文档，把这条要求说清楚或去掉，再重新起草。\n\n${draft.missing_terms.map((t) => `### ${t.phrase}\n\n${t.why}\n\n\`\`\`turtle\n${t.proposed_ttl.trim()}\n\`\`\``).join('\n\n')}`
      : null,
    draft && draft.golden_cases.length > 0
      ? `## 建议的黄金用例\n\n${table(['客户', '预期'], draft.golden_cases.map((g) => [g.description, EXPECT[g.expect]]))}`
      : null,
    run.status === 'ready' ? publishing(checked!, relative(ROOT, drafts), base) : null,
  ];
  return `${sections.filter((s) => s !== null).join('\n\n')}\n`;
}

/** 条件写成一行 YAML，和口径文件里写的一样。引文在旁边一列，这里不重复。 */
const asWritten = (condition: Condition, base: Base) => `\`${oneLine(collapse(condition, base.functions))}\``;

function conditions({ rule, manifest }: CheckedDraft, base: Base): string {
  const own = manifest.conditions.filter((c) => c.layer === 'eligibility');
  // 最外层是“或”时，整组是一条
  const written: Condition[] = 'all' in rule.when ? rule.when.all : [rule.when];
  const released = base.campaigns.find((c) => c.campaign === rule.campaign);
  return [
    `## 口径\n\n${rule.rule} 第 ${rule.version} 版，${rule.effective.from} 至 ${rule.effective.to} 生效，出处是“${rule.source.section}”。下面几条都要满足。`,
    table(['文档原句', '回读（将要执行的内容）', '条件'], own.map((c, i) => [c.quote!, c.text, asWritten(written[i]!, base)])),
    released ? `正在运行的是第 ${released.version} 版：\n\n${list(released.conditions.filter((c) => c.layer === 'eligibility').map((c) => c.text))}` : null,
    `活动类上继承到的策略，自动生效，不写在口径里：\n\n${list(manifest.conditions.filter((c) => c.layer !== 'eligibility').map((c) => c.text))}`,
  ].filter((s) => s !== null).join('\n\n');
}

/** 文档里写着这个日期的那一行。年月日之间怎么隔开不限；省了年份、写成“月底”这类的找不到，要人核对。 */
function lineWith(date: string, { text }: ActivityDoc): string {
  const [y, m, d] = date.split('-').map(Number);
  const written = new RegExp(`${y}\\D{1,3}0?${m}\\D{1,3}0?${d}(?!\\d)`);
  return text.split('\n').find((line) => written.test(line))?.trim() ?? `（没有找到 ${date}，对着原文核对）`;
}

function facts({ campaign: c }: Draft, base: Base, doc: ActivityDoc): string {
  const { campaigns, vocabulary } = base.semantics;
  const released = campaigns.find((k) => k.definedIn === ruleFileOf(doc));
  const level = c.quotes.minRiskLevel;
  const unsaid = level !== null && !new RegExp(`(?<!\\d)${c.minRiskLevel}(?!\\d)`).test(level);
  const className = (name: string) => `${vocabulary.classes.get(name)?.label ?? '？'}（${name}）`;
  const risk = (level: number | null) => (level === null ? '没有要求' : `${level} 级`);
  const rows: [item: string, draft: string, quote: string | null, released: string | undefined][] = [
    ['活动名称', c.label, null, released?.label],
    ['活动类', className(c.class), null, released && className(released.class)],
    ['起止日期', `${c.validFrom} 至 ${c.validTo}`, [...new Set([lineWith(c.validFrom, doc), lineWith(c.validTo, doc)])].join(''), released && `${released.validFrom} 至 ${released.validTo}`],
    ['最低风险等级', risk(c.minRiskLevel), unsaid ? `${level}（这句里没有 ${c.minRiskLevel}，对着原文核对）` : level, released && risk(released.minRiskLevel)],
    ['权益', c.benefit, c.quotes.benefit, released?.benefit],
    ['必须披露语', c.mandatoryDisclosure ?? '没有', c.quotes.mandatoryDisclosure, released && (released.mandatoryDisclosure ?? '没有')],
  ];
  const head = ['项目', '草稿', '文档原句', ...(released ? ['正在运行的发布'] : [])];
  const body = rows.map(([item, value, quote, before]) => [item, value, quote ?? '', ...(released ? [before === value ? '相同' : before!] : [])]);
  return `## 活动事实\n\n${table(head, body)}\n\n优先级和互斥组文档里没有取值，由人定${released ? '，这里沿用原来的' : ''}。`;
}

/** 上面几节都是从草稿出发的，草稿漏掉的要求在那里看不出来，只能对着原文找。 */
function original(doc: ActivityDoc, draft: Draft): string {
  const plain = (s: string) => s.replaceAll('**', ''); // 文档自己的加粗去掉，免得和引用过的混在一起
  const text = plain(doc.text);
  const quoted: boolean[] = new Array(text.length).fill(false);
  // 和检查时一样，不计较空白的多少。出现几次就标几次
  for (const quote of quotesOf(draft)) {
    const pattern = plain(quote).trim().split(/\s+/).map((part) => RegExp.escape(part)).join('\\s+');
    for (const { index, 0: found } of text.matchAll(new RegExp(pattern, 'g'))) quoted.fill(true, index, index + found.length);
  }
  // 加粗不能跨行。两头也不能是标点：标点外面紧挨着汉字时，加粗不会生效，还会一直连到下一处
  for (const { index } of text.matchAll(/\n/g)) quoted[index] = false;
  const isWord = (i: number) => /[\p{L}\p{N}]/u.test(text[i]!);
  for (let i = 0; i < text.length; i++) if (!quoted[i - 1] && !isWord(i)) quoted[i] = false;
  for (let i = text.length - 1; i >= 0; i--) if (!quoted[i + 1] && !isWord(i)) quoted[i] = false;
  let marked = '';
  for (let i = 0; i <= text.length; i++) marked += `${(quoted[i] ?? false) === (quoted[i - 1] ?? false) ? '' : '**'}${text[i] ?? ''}`;
  return `## 文档全文\n\n加粗的是草稿引用过的原句。没有加粗的要求不在草稿里，逐句看有没有漏掉的。\n\n${quoteBlock(marked)}`;
}

/** 认不认得出是照字样猜的，会猜错：客户经理看不到的要求，人要在这里看一遍。 */
function skipped(doc: ActivityDoc): string {
  if (!hasSection(doc, '五、注意事项')) return '文档里没有“五、注意事项”这一节，补上才存得了发布。';
  const notes = notesIn(doc).skipped;
  return notes.length === 0 ? '没有略去的，都会列给客户经理。' : `下面几句程序当成已经管住的，不列给客户经理。逐句看有没有不该略去的，有就改 src/outreach/guide.ts 里的筛法。\n\n${list(notes)}`;
}

function impact({ total, hits, change, overlaps, samples }: Preview): string {
  const share = total === 0 ? '' : `，占全部 ${people(total)}的 ${((100 * hits) / total).toFixed(2)}%`;
  const examples = (who: string, why: string, items: string[]) => (items.length === 0 ? null : `${who}的例子，${why}：\n\n${list(items)}`);
  return [
    `## 影响预览\n\n命中 **${people(hits)}**${share}。${change
      ? `比正在运行的第 ${change.version} 版（${people(change.before)}）多 ${people(change.added)}，少 ${people(change.removed)}。`
      : '这是新活动，没有可比的版本。'}`,
    change && examples('多出来', '按现在的口径没过的条件', change.addedExamples),
    change && examples('少掉', '按草稿没过的条件', change.removedExamples),
    `### 和其他活动的重叠\n\n${overlaps.length === 0 ? '没有重叠。' : table(['活动', '人数', '重叠', '占草稿命中'],
      overlaps.map((o) => [`${o.label}（${o.campaign}）`, formatNumber(o.customers), formatNumber(o.shared), `${((100 * o.shared) / hits).toFixed(1)}%`]))}`,
    samples.length === 0 ? null : `### 命中样本\n\n抽 ${samples.length} 位，不带客户号，只有折算后的值。\n\n${table(
      ['条件', ...samples.map((_, i) => `样本 ${i + 1}`)],
      samples[0]!.map((c, row) => [c.text, ...samples.map((s) => `${s[row]!.shown ?? ''} ${MARK[s[row]!.status]}`.trim())]))}`,
  ].filter((s) => s !== null).join('\n\n');
}

function health({ manifest, rule }: CheckedDraft, { findings }: Preview, base: Base): string {
  const label = (name: string) => (name === manifest.campaign ? manifest.label : base.campaigns.find((c) => c.campaign === name)!.label);
  const policies = manifest.conditions.filter((c) => c.layer !== 'eligibility');
  const lines = [
    ...findings.map((f) => `${f.campaigns.map(label).join(' 和 ')}：${FINDING_TEXT[f.kind]}${f.kind === 'nobody' ? '' : `，${people(f.customers)}`}`),
    ...manifest.conditions.filter((c) => c.layer === 'eligibility' && policies.some((p) => p.text === c.text)).map((c) => `“${c.text}”和继承到的策略重复，可以去掉`),
    ...(manifest.inEffect ? [] : [`基准日 ${base.asOf} 不在生效期 ${rule.effective.from} 至 ${rule.effective.to} 内，现在发布不会圈人`]),
  ];
  return lines.length === 0 ? '没有发现。' : list(lines);
}

function publishing({ facts: f, rule }: CheckedDraft, drafts: string, base: Base): string {
  const file = basename(f.definedIn);
  const unnamed = [...aggregatesIn(collapse(rule.when, base.functions))].map(({ condition }) => `\`${oneLine(condition)}\``);
  const steps = [
    `核对上面每一条，不对就改 ${drafts}/ 里的文件，或者改文档重新起草。`,
    ...(unnamed.length === 0 ? [] : [`这${unnamed.length === 1 ? '条' : '几条'}汇总和现有的函数都对不上：${unnamed.join('、')}。先看 functions/ 里有没有能用的，没有就加一个；只问有没有的，也可以改写成 not_exists。把 ${drafts}/${file} 里的换掉，不然过不了发布的检查。`]),
    `把 ${drafts}/${file} 放到 ${f.definedIn}；把 ${drafts}/campaign.ttl 放进 ontology/campaigns.ttl，${f.priority === null ? '补上优先级' : `替换原来 :${rule.campaign} 那一段`}。`,
    '执行 `pnpm release:create --by <经办> --reviewed-by <复核> --use`，两个名字不能相同。',
  ];
  return `## 发布\n\n${steps.map((step, i) => `${i + 1}. ${step}`).join('\n')}`;
}
