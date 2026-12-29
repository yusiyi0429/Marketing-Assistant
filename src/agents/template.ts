// prompts/ 下的提示词：读出来，把 {{名字}} 换成值。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROMPTS_DIR } from '../config.ts';

export const readPrompt = (path: string): string => readFileSync(join(PROMPTS_DIR, path), 'utf8');

export const fill = (template: string, values: Record<string, string>): string =>
  template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name]!);
