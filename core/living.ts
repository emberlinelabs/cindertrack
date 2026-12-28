import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { processesBelow, signal } from '../adapters/processes.ts';
import { foldersIn, noteIn } from '../shells/socket.ts';

/** A process that lives on without a core: a runner for each chat, and those that keep the shells. */
export interface Living {
  pid: number;
  is: 'runner' | 'shells';
  /** Of a runner: its agent works or waits for an answer. */
  busy: boolean;
  /** Where it writes down what it has. */
  folder: string;
}

/** Throws where nobody can say what runs. */
export function livingIn(data: string): Living[] {
  const runs = namesIn(path.join(data, 'run')).map((name) => ({ file: path.join(data, 'run', name, 'state.json'), is: 'runner' as const }));
  return [...runs, ...foldersIn(data).map((folder) => ({ file: noteIn(folder), is: 'shells' as const }))].flatMap(({ file, is }) => {
    const { pid, busy = false } = read<{ pid?: number; busy?: boolean }>(file) ?? {};
    if (!pid) return [];
    // The number may belong to somebody else by now: only one that was started with a folder of theirs is theirs.
    // `ps` writes letters beyond ASCII as they are only in such a language, and a home folder may have some.
    const { stdout, error } = spawnSync('ps', ['-ww', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: process.platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8' } });
    if (error) throw error;
    return stdout.includes(`${data}${path.sep}`) ? [{ pid, is, busy, folder: path.dirname(file) }] : [];
  });
}

/** What goes on in a data folder without its core, with that of the people who were invited there. */
export function goesOn(home: string): { runners: Living[]; keepers: Living[]; terminals: number } {
  const living = [home, ...namesIn(path.join(home, 'people')).map((id) => path.join(home, 'people', id, 'data'))].flatMap(livingIn);
  const keepers = living.filter(({ is }) => is === 'shells');
  // Without the process that keeps them, "running" is only what stood there last.
  const kept = keepers.flatMap(({ folder }) => namesIn(folder).map((name) => path.join(folder, name)));
  const terminals = kept.filter((file) => file.endsWith('.shell') && read<{ state?: string }>(file)?.state === 'running').length;
  return { runners: living.filter(({ is }) => is === 'runner'), keepers, terminals };
}

/** Ends all of it. A runner writes down how its turn ended before it goes. */
export async function endAllIn(home: string): Promise<void> {
  const { runners, keepers } = goesOn(home);
  // What runs in a terminal is told as when its window closes: a shell does not heed the other word.
  const within = keepers.flatMap(({ pid }) => processesBelow(pid));
  for (const pid of within) signal(pid, 'SIGHUP');
  const all = [...runners, ...keepers].map(({ pid }) => pid);
  for (const pid of all) signal(pid, 'SIGTERM');
  const left = () => [...within, ...all].filter((pid) => signal(pid, 0));
  // A runner gives its agent five seconds.
  for (const giveUp = Date.now() + 8_000; left().length > 0 && Date.now() < giveUp; ) await pause(50);
  for (const pid of left()) for (const one of [...processesBelow(pid), pid]) signal(one, 'SIGKILL');
}

const namesIn = (folder: string): string[] => (existsSync(folder) ? readdirSync(folder) : []);

function read<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}
