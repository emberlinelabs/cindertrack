import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, realpathSync } from 'node:fs';
import path from 'node:path';

import { agentFolderOf, homeOf } from './find.ts';
import { placeOf } from './judge.ts';
import { trouble } from './link.ts';

/** Finds the file of a chat. By its id Pi would also take a part of another id, and for a missing file it silently begins a new chat. */
export function fileOfSession(id: string, folder: string, environment: NodeJS.ProcessEnv): string {
  const file = fileIn(sessionFolders(folder, environment), id);
  if (!file) throw trouble('session-gone', "Pi's file of this chat is gone, nothing was sent");
  return file;
}

/** The files lie in the folders themselves or one below them. */
export function fileIn(folders: readonly string[], id: string): string | null {
  for (const root of folders) {
    for (const inside of ['', ...entries(root)]) {
      for (const name of entries(path.join(root, inside))) {
        const file = path.join(root, inside, name);
        if (name.endsWith(`${id}.jsonl`) && headOf(file)?.id === id) return file;
      }
    }
  }
  return null;
}

const entries = (folder: string): string[] => {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
};

export function sessionFolders(folder: string, environment: NodeJS.ProcessEnv): string[] {
  const agent = agentFolderOf(environment);
  const named = [environment.PI_CODING_AGENT_SESSION_DIR, settingIn(path.join(folder, '.pi')), settingIn(agent)];
  return [...named.map((given) => (given ? placeOf(given, folder, homeOf(environment)) : null)).filter((place) => place !== null), path.join(agent, 'sessions')];
}

function settingIn(folder: string): unknown {
  try {
    return JSON.parse(readFileSync(path.join(folder, 'settings.json'), 'utf8')).sessionDir;
  } catch {
    return undefined;
  }
}

/** The first line says whose chat it is; OMP writes its title before that. */
function headOf(file: string): { id?: string; cwd?: string } | null {
  try {
    const bytes = Buffer.alloc(16_384);
    const from = openSync(file, 'r');
    try {
      const length = readSync(from, bytes);
      const [first, second] = bytes.toString('utf8', 0, length).split('\n');
      const head = JSON.parse(first!);
      return head.type === 'title' ? JSON.parse(second!) : head;
    } finally {
      closeSync(from);
    }
  } catch {
    return null;
  }
}

/** A chat that goes on works in the folder its file names, wherever Pi is started; every question would then be judged by the wrong folder. */
export function checkFolder(file: string, folder: string): void {
  const own = headOf(file)?.cwd;
  if (own === undefined) return;
  if (!existsSync(own)) throw trouble('no-folder', `The folder of this chat is gone (${own}), nothing was sent. A copy of the chat can go on here.`);
  if (realpathSync(own) !== realpathSync(folder)) throw trouble('other-folder', `This chat belongs to ${own}, nothing was sent. A copy of it can go on here.`);
}

/** What a folder brings along that Pi loads only when a person trusts it. */
export function untrustedParts(folder: string): string[] {
  const own = ['settings.json', 'mcp.json', 'extensions', 'skills', 'prompts', 'themes', 'SYSTEM.md', 'APPEND_SYSTEM.md'].map((name) => path.join('.pi', name));
  const found = own.filter((name) => existsSync(path.join(folder, name)));
  for (let at = folder; ; at = path.dirname(at)) {
    if (existsSync(path.join(at, '.agents', 'skills'))) found.push(path.join(at, '.agents', 'skills'));
    if (path.dirname(at) === at) return found;
  }
}
