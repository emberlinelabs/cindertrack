import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { newId } from '../../protocol/ids.ts';
import type { LastingRule } from '../contract.ts';

/** Where Claude itself writes what is allowed from then on, by how long it lasts. */
const fileOf = ({ lasts, folder }: LastingRule, environment: NodeJS.ProcessEnv) =>
  lasts === 'project'
    ? path.join(folder, '.claude', 'settings.local.json')
    : path.join(environment.CLAUDE_CONFIG_DIR || path.join(environment.HOME || os.homedir(), '.claude'), 'settings.json');

const isFields = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Those of `known` that were shown in one text, with commas between them. A rule may hold commas itself, so the longest that fits is taken each time. */
function rulesIn(shown: string, known: string[]): Set<string> {
  const longestFirst = known.filter(Boolean).sort((a, b) => b.length - a.length);
  const found = new Set<string>();
  for (let left = `${shown}, `; left !== ''; ) {
    const one = longestFirst.find((rule) => left.startsWith(`${rule}, `));
    if (one) found.add(one);
    // One that is gone already: past the whole of it, and not to what stands within its brackets.
    left = left.slice((one ? one.length : /^(?:\w+\(.*?\)|.*?)(?=, )/s.exec(left)![0].length) + 2);
  }
  return found;
}

/** Takes a rule out of the settings again; a Claude that runs sees that by itself. */
export async function forget(rule: LastingRule, environment: NodeJS.ProcessEnv): Promise<boolean> {
  const link = fileOf(rule, environment);
  if (!fs.existsSync(link)) return false;
  // Often a link into somebody's own folder of settings: that stays one.
  const file = fs.realpathSync(link);
  const settings: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!isFields(settings) || !isFields(settings.permissions)) return false;
  const { permissions } = settings;
  let found = false;
  for (const name of ['allow', 'additionalDirectories']) {
    const all = permissions[name];
    if (!Array.isArray(all)) continue;
    const gone = rulesIn(rule.rule, all.filter((one) => typeof one === 'string'));
    const left = all.filter((one) => !gone.has(one));
    found ||= left.length < all.length;
    permissions[name] = left;
  }
  if (!found) return false;
  const fresh = `${file}.${newId()}`;
  fs.writeFileSync(fresh, `${JSON.stringify(settings, null, 2)}\n`, { mode: fs.statSync(file).mode });
  fs.renameSync(fresh, file);
  return true;
}
