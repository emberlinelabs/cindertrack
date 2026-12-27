// Ending a program that listens on a port, with the job it belongs to, and never one of ours or an agent.

import { globSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { abouts } from '../../adapters/index.ts';
import { signal } from '../../adapters/processes.ts';
import { within, type Room } from '../files/places.ts';
import { run } from '../git/run.ts';
import { Refusal } from '../refusal.ts';
import { foldersOf, listenersIn } from './around.ts';

interface Process {
  pid: number;
  parent: number;
  /** The job it is part of. */
  job: number;
  user: number;
  /** With this it is the same one also when its number was given away anew. */
  began: string;
  words: string[];
}

const patience = 3_000;

async function processes(): Promise<Map<number, Process>> {
  const { out } = await run('ps', ['-Aww', '-o', 'pid=,ppid=,pgid=,uid=,lstart=,args='], '/', { env: { ...process.env, LC_ALL: 'C' } });
  const all = new Map<number, Process>();
  for (const line of String(out).split('\n')) {
    const [, pid, parent, job, user, began, args] = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(.*)$/.exec(line) ?? [];
    if (pid) all.set(Number(pid), { pid: Number(pid), parent: Number(parent), job: Number(job), user: Number(user), began: began!, words: args!.split(/\s+/) });
  }
  return all;
}

const nameOf = (word = ''): string => path.basename(word).replace(/^-/, '').replace(/\.(?:c|m)?js$/, '');
const shells = new Set(['sh', 'bash', 'zsh', 'fish', 'dash', 'ksh', 'nu', 'pwsh']);
const isShell = ({ words }: Process): boolean => shells.has(nameOf(words[0]));
/** One a person types into, and not one that carries out a line or a file. */
const isTypedInto = (one: Process): boolean => isShell(one) && one.words.slice(1).every((word) => /^--?\w/.test(word) && !/^-[a-z]*c[a-z]*$/.test(word));

const runnersIn = (home: string) => new Set(globSync('*/state.json', { cwd: path.join(home, 'run') }).flatMap((file) => {
  try {
    return [(JSON.parse(readFileSync(path.join(home, 'run', file), 'utf8')) as { pid: number }).pid];
  } catch {
    return [];
  }
}));
const agentNames = () => new Set(abouts().flatMap(({ id, signIn }) => [id as string, nameOf(signIn?.split(' ')[0])]).filter(Boolean));

/** What must never be ended from here: this core, the runners of its chats, and agents, whoever began them. */
function guardOf(all: Map<number, Process>, home: string): (one: Process) => boolean {
  const [runners, agents] = [runnersIn(home), agentNames()];
  /** An agent begins its commands through a shell. What has none between itself and the runner is the agent. */
  const isOfRunner = (one: Process): boolean => {
    for (let at: Process | undefined = one; at && !isShell(at); at = all.get(at.parent)) if (runners.has(at.pid) || runners.has(at.parent)) return true;
    return false;
  };
  return (one) => one.pid === process.pid || one.pid <= 1 || agents.has(nameOf(one.words[0])) || agents.has(nameOf(one.words[1])) || isOfRunner(one);
}

/**
 * Which of those that listen in a project belong to it, by their number and the folder of the project. Left out is this core and what a
 * runner has begun itself: a command of an agent has the agent above it, also where its shell has given way to it. The service that an agent leaves behind has
 * nobody above it; it is known by the agent's program, unless that lies in the project.
 */
export async function ofProject(home: string, listeners: Map<number, string>): Promise<Set<number>> {
  if (listeners.size === 0) return new Set();
  const [all, runners, agents] = [await processes(), runnersIn(home), agentNames()];
  const liesIn = (folder: string, word: string) => {
    try {
      return within(folder, realpathSync(path.resolve(folder, word))) !== null;
    } catch {
      return false;
    }
  };
  const isAgent = (word = '', folder: string) => agents.has(nameOf(word)) && !(word.includes('/') && liesIn(folder, word));
  return new Set([...listeners].filter(([pid, folder]) => {
    const one = all.get(pid);
    return one && pid !== process.pid && !runners.has(one.parent) && !isAgent(one.words[0], folder) && !isAgent(one.words[1], folder);
  }).map(([pid]) => pid));
}

/** A project as wide as this holds programs that have nothing to do with it. */
export const isTooWide = (folder: Room): boolean => folder === realpathSync(homedir()) || path.dirname(folder) === folder;

/** Those of a folder that listen and may be ended from here. */
export async function endable(folder: Room, home: string, ids: number[]): Promise<Set<number>> {
  if (isTooWide(folder) || ids.length === 0) return new Set();
  const all = await processes();
  const isGuarded = guardOf(all, home);
  return new Set(ids.filter((id) => all.has(id) && !isGuarded(all.get(id)!)));
}

/** Everything is looked at again now: the person saw it a while ago, and numbers are given away anew. */
export async function stopPort(folder: Room, home: string, { port, pid }: { port: number; pid: number }): Promise<void> {
  if (isTooWide(folder)) throw new Refusal(409, 'too-wide', 'Nothing is stopped from here in a project that is the home folder or a whole disk.');
  const changed = () => new Refusal(409, 'changed', `What listens on port ${port} is not what you saw any more. Look again.`);
  const isThere = async () => (await listenersIn(folder)).some((one) => one.port === port && one.pid === pid);
  if (!(await isThere())) throw changed();
  const all = await processes();
  const isGuarded = guardOf(all, home);
  const its = all.get(pid);
  if (!its || its.user !== process.getuid!()) throw changed();
  if (isGuarded(its)) throw new Refusal(409, 'guarded', 'This is an agent, or CinderTrack itself. It is not stopped from here.');

  const targets = await targetsOf(its, all, isGuarded, folder);
  const send = (name: NodeJS.Signals) => targets.forEach((one) => signal(one.pid, name));
  send('SIGTERM');
  const alive = async () => {
    const now = await processes();
    return targets.filter((one) => now.get(one.pid)?.began === one.began);
  };
  for (const end = Date.now() + patience; Date.now() < end && (await alive()).length > 0; ) await pause(150);
  for (const one of await alive()) signal(one.pid, 'SIGKILL');
  for (const end = Date.now() + patience; Date.now() < end && (await alive()).length > 0; ) await pause(50);
  if ((await listenersIn(folder)).some((one) => one.port === port)) throw new Refusal(409, 'came-back', `Something listens on port ${port} again. Whatever began it may have begun it anew.`);
}

/** Its whole job, unless somebody else is in that: then it alone, with what it has started itself. */
async function targetsOf(its: Process, all: Map<number, Process>, isGuarded: (one: Process) => boolean, folder: Room): Promise<Process[]> {
  const job = [...all.values()].filter((one) => one.job === its.job);
  const folders = await foldersOf(job.map((one) => one.pid), folder);
  const isOurs = (one: Process) => !isGuarded(one) && !isTypedInto(one) && one.user === its.user && folders.has(one.pid) && within(folder, folders.get(one.pid)!) !== null;
  const own = job.every(isOurs) ? job : [its];
  const found = new Set(own);
  for (const one of found) for (const child of all.values()) if (child.parent === one.pid && !isGuarded(child)) found.add(child);
  return [...found];
}
