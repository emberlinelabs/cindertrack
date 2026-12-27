import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { newId } from '../../protocol/ids.ts';
import type { LastingRule } from '../contract.ts';
import { shownCommand } from './asks.ts';

const command = /^\s*prefix_rule\(\s*pattern\s*=\s*(\[.*?\])\s*,\s*decision\s*=\s*"allow"/;
const network = /^\s*network_rule\(.*?\bhost\s*=\s*"([^"]+)".*?\bdecision\s*=\s*"(\w+)"/;

/** What a line of the file allows or forbids, as the question showed it; null for a line that no answer has written. */
function shownBy(line: string): string | null {
  const [, words] = command.exec(line) ?? [];
  if (words) {
    try {
      return shownCommand(JSON.parse(words));
    } catch {
      return null;
    }
  }
  const [, host, decision] = network.exec(line) ?? [];
  return host ? `${decision === 'allow' ? 'allow' : 'deny'} ${host}` : null;
}

/** Codex keeps what is allowed from then on as lines of one file. It reads them when it starts. */
export async function forget({ rule }: LastingRule, environment: NodeJS.ProcessEnv): Promise<boolean> {
  const link = path.join(environment.CODEX_HOME || path.join(environment.HOME || os.homedir(), '.codex'), 'rules', 'default.rules');
  if (!fs.existsSync(link)) return false;
  const file = fs.realpathSync(link);
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  // Answers from before the sign at the end stood there without it.
  const left = lines.filter((line) => ![rule, `${rule} …`].includes(shownBy(line) ?? ''));
  if (left.length === lines.length) return false;
  const fresh = `${file}.${newId()}`;
  fs.writeFileSync(fresh, left.join('\n'), { mode: fs.statSync(file).mode });
  fs.renameSync(fresh, file);
  return true;
}
