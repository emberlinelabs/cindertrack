import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { personsFiles, type OwnData } from '../fence.ts';
import { agentFolderOf, homeOf } from './find.ts';
import { trouble } from './link.ts';
import { piPlaces } from './places.ts';

/** The keys that run a command, as they were before Pi first worked behind a fence. */
const knownKeys = 'cindertrack-known-keys.json';
/**
 * What starts something later or tells Pi what to do. `oauth.json`: Pi makes an `auth.json` of it when there is none.
 * shortcut: `trust.json`, by which Pi in a terminal trusts a folder, stays open, until the fence on Linux can close a file that is not there without
 * showing an empty one, which Pi calls broken.
 */
const closed = ['settings.json', 'models.json', 'oauth.json', 'SYSTEM.md', 'APPEND_SYSTEM.md', 'extensions', 'prompts', 'themes', 'bin', 'install', 'npm', 'git', 'tools', knownKeys];

/** For the fence. `auth.json` stays open, because Pi renews its sign-ins there: `checkKeys` looks after it. */
export function ownDataOf(environment: NodeJS.ProcessEnv): OwnData {
  const own = agentFolderOf(environment);
  return { write: [own], closed: [...closed.map((name) => path.join(own, name)), ...personsFiles(piPlaces.person({ home: homeOf(environment), environment, project: null }))] };
}

/** Pi runs a key that begins with "!" as a command, outside every fence once it is started without one. */
function commandsIn(file: string): string[] {
  try {
    // Pi reads past this mark too.
    const all: Record<string, { key?: unknown } | null> = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    return Object.values(all).flatMap((one) => (typeof one?.key === 'string' && one.key.startsWith('!') ? [one.key] : []));
  } catch {
    // Not there, or nothing that Pi could read either.
    return [];
  }
}

function knownIn(file: string): string[] {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    // Cut off while it was written: then none is known.
    return [];
  }
}

/** Before every start of Pi. Throws when a key runs a command that was not there before Pi worked behind a fence: the agent may have written it. */
export function checkKeys(environment: NodeJS.ProcessEnv, isFenced = false): void {
  const own = agentFolderOf(environment);
  const file = path.join(own, 'auth.json');
  const kept = path.join(own, knownKeys);
  const commands = commandsIn(file);
  if (existsSync(kept)) {
    const known = knownIn(kept);
    if (commands.some((one) => !known.includes(one))) throw trouble('strange-key', `Pi was not started: ${file} has a key that runs a command and was not there before Pi worked behind a fence. If it is not yours, remove it. If it is yours, delete ${kept} and try again.`);
  } else if (isFenced) writeFileSync(kept, JSON.stringify(commands), { mode: 0o600 });
}
