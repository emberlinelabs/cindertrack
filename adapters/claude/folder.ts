import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { StartInput } from '../../protocol/commands.ts';
import { processesBelow, signal } from '../processes.ts';
import { trouble } from './asks.ts';

/** The name of our plugin and of our server, as Claude writes them before each skill and tool. */
export const house = 'cindertrack';
/** The name of the mod beside it. */
const noteMod = `${house}-early-note`;
/** Our tools that have the core run a command. */
const running = [`mcp__${house}__goal_prove`, `mcp__${house}__terminal_run`, `mcp__${house}__remote_run`];
export const bringsCommand = (tool: string): boolean => running.includes(tool);

/** A folder for the temporary files and the skills of this chat. Wherever it stands, its name says which chat it belongs to. */
export function folderOf({ chatId, scratch }: StartInput): string {
  const folder = path.join(scratch ?? os.tmpdir(), `cindertrack-${chatId.replace(/[^\w-]/g, '_')}`);
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const { uid } = fs.lstatSync(folder);
  if (!fs.lstatSync(folder).isDirectory() || (process.getuid && uid !== process.getuid())) throw trouble('no-folder', `${folder} belongs to somebody else`);
  return folder;
}

/** Skills reach Claude as a plugin that holds links to these folders and nothing else. */
export function pluginOf(folder: string, skills: StartInput['skills']) {
  if (skills.length === 0) return [];
  const plugin = path.join(folder, 'plugin');
  fs.rmSync(plugin, { recursive: true, force: true });
  fs.mkdirSync(path.join(plugin, '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: house }));
  fs.mkdirSync(path.join(plugin, 'skills'));
  for (const skill of skills) {
    if (!/^[\w-]+$/.test(skill.id)) throw trouble('wrong-skill', `"${skill.id}" is not the name of a skill`);
    fs.symlinkSync(skill.folder, path.join(plugin, 'skills', skill.id), 'junction');
  }
  return [{ type: 'local' as const, path: plugin, skipMcpDiscovery: true }];
}

/** What writes the summary before the context is full (`early-note.ts`), as a mod of Claude Code. Apart from the skills, so that they are there whatever becomes of it. */
export function noteModOf(folder: string) {
  const plugin = path.join(folder, 'early-note');
  fs.rmSync(plugin, { recursive: true, force: true });
  for (const one of ['.claude-plugin', 'hooks']) fs.mkdirSync(path.join(plugin, one), { recursive: true });
  fs.writeFileSync(path.join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: noteMod }));
  fs.writeFileSync(path.join(plugin, 'hooks', 'hooks.json'), JSON.stringify({ modules: ['./early-note.ts'] }));
  // Built, it lies beside this file as well.
  fs.copyFileSync(path.join(import.meta.dirname, 'early-note.ts'), path.join(plugin, 'hooks', 'early-note.ts'));
  return { type: 'local' as const, path: plugin, skipMcpDiscovery: true };
}

/**
 * Ends what a crash left of this chat. Commands live on when Claude dies, and Claude goes on with its turn when we die: nobody would hear of
 * either, and a second Claude would work on the same chat. Both name the folder of the chat in their own line, though it may have stood
 * elsewhere then.
 */
export function endLeftovers(folder: string) {
  if (process.platform === 'win32') return;
  const marks = [`/${path.basename(folder)}/claude-`, `/${path.basename(folder)}"`];
  const { stdout } = spawnSync('ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8', timeout: 5_000, maxBuffer: 64 * 1024 * 1024 });
  for (const line of (stdout ?? '').split('\n')) {
    const pid = Number.parseInt(line, 10);
    if (!pid || pid === process.pid || !marks.some((mark) => line.includes(mark))) continue;
    for (const one of [...processesBelow(pid), pid]) signal(one, 'SIGKILL');
  }
}
