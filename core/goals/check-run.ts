import { execFile, spawn } from 'node:child_process';
import { promisify, stripVTControlCharacters } from 'node:util';

import { behind, inFence } from '../../adapters/fence.ts';
import type { Fence } from '../../protocol/commands.ts';
import { measured, plainly, targetOf, type Target } from '../../protocol/measured.ts';
import { withoutSecrets } from '../agent-files/secrets.ts';
import { Refused } from './states.ts';

export const checkLimit = 10 * 60_000;
const tailBytes = 4096;

export interface Ran {
  /** Null: it did not end by itself, or never began. */
  exitCode: number | null;
  stopped: 'limit' | 'dropped' | null;
  /** The last 4 KB of what it printed on both outputs. */
  tail: string;
  /** What it printed as its answer, without its complaints, up to `answer` bytes from the end; empty when nobody asked for it. */
  answer: string;
  /** Milliseconds. */
  took: number;
}

/** How long a command may take: by the project's own setting, else by the general one. */
export function minutesFor(rows: { get(scope: string, name: string): unknown }, projectId: string): number {
  const set = Number(rows.get(projectId, 'checkMinutes') ?? rows.get('all', 'checkMinutes'));
  return set > 0 ? set : checkLimit / 60_000;
}

interface RunOptions {
  folder: string;
  environment: NodeJS.ProcessEnv;
  limit?: number;
  signal?: AbortSignal;
  answer?: number;
  /** For a command that an agent behind a fence has named. */
  fence?: Fence;
  /** Everybody else goes first. */
  isLow?: boolean;
}

/** Runs a command through the person's shell. Never throws: a check that could not run is a check that failed. */
export async function runCheck(command: string, { folder, environment, limit = checkLimit, signal, answer = 0, fence, isLow = false }: RunOptions): Promise<Ran> {
  if (signal?.aborted) return { exitCode: null, stopped: 'dropped', tail: '', answer: '', took: 0 };
  const beganAt = Date.now();
  // Its own process group, so that all of it can be stopped at once.
  const shell = environment.SHELL || '/bin/sh';
  let its = isLow ? { program: '/usr/bin/nice', words: ['-n', '15', shell, '-c', command] } : { program: shell, words: ['-c', command] };
  try {
    if (fence) its = behind(fence, its.program, its.words);
  } catch (error) {
    return { exitCode: null, stopped: null, tail: (error as Error).message, answer: '', took: 0 };
  }
  const child = spawn(its.program, its.words, {
    cwd: folder,
    env: fence ? inFence(fence, environment) : environment,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let tail = Buffer.alloc(0);
  let stopped: Ran['stopped'] = null;
  let failure = '';
  const keep = (chunk: Buffer) => void (tail = Buffer.concat([tail, chunk]).subarray(-tailBytes));
  // In pieces, and joined at the end: a long answer would be copied again with each of them.
  const answered: Buffer[] = [];
  let bytes = 0;
  child.stdout.on('data', (chunk: Buffer) => {
    keep(chunk);
    if (answer === 0) return;
    answered.push(chunk);
    bytes += chunk.length;
    while (bytes - answered[0]!.length >= answer) bytes -= answered.shift()!.length;
  });
  child.stderr.on('data', keep);

  async function stop(why: 'limit' | 'dropped') {
    if (child.exitCode === null) {
      stopped ??= why;
      if (child.pid) await killAll(child.pid);
    }
    // Somebody who left the group may still hold the outputs open.
    child.stdout.destroy();
    child.stderr.destroy();
  }
  const onAbort = () => void stop('dropped');
  const timer = setTimeout(() => void stop('limit'), limit);
  signal?.addEventListener('abort', onAbort);

  await new Promise<void>((over) => {
    child.on('close', () => over());
    child.on('error', (error) => {
      failure = error.message;
      over();
    });
    // What the shell left in the background would keep the outputs open until the limit.
    child.on('exit', () => child.pid && kill(-child.pid));
  });
  clearTimeout(timer);
  signal?.removeEventListener('abort', onAbort);
  // It is kept as a proof and shown to agents: what a program prints of a secret that was set here goes no further.
  const said = (text: string) => withoutSecrets(stripVTControlCharacters(text), environment);
  return { exitCode: stopped || failure ? null : child.exitCode, stopped, tail: said(failure || textOf(tail)), answer: said(textOf(Buffer.concat(answered).subarray(-answer || undefined))), took: Date.now() - beganAt };
}

/** The cut may have gone through a letter. */
const textOf = (end: Buffer) => new TextDecoder().decode(end.subarray(end.findIndex((byte) => (byte & 0xc0) !== 0x80)));

function kill(pid: number): void {
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // It is gone already.
  }
}

/** The group, and also those who left it but are still children of children: test runners start browsers that way. */
async function killAll(pid: number): Promise<void> {
  const list = await promisify(execFile)('ps', ['-A', '-o', 'pid=,ppid=']).catch(() => ({ stdout: '' }));
  const parents = list.stdout.trim().split('\n').map((line) => line.trim().split(/\s+/).map(Number));
  const family = [pid];
  for (const one of family) family.push(...parents.filter(([, parent]) => parent === one).map(([its]) => its!));
  for (const one of [-pid, ...family]) kill(one);
}

export function readTarget(text: string): Target {
  const target = targetOf(text);
  if (target === 'none') throw new Refused('goal-target', `"${text}" is no target. Write one like "< 17 ms", ">= 60" or "= 0".`);
  if (target === 'unclear') throw new Refused('goal-target', `The number in "${text}" can be read in more than one way. ${plainly}`);
  return target;
}

/** The last number printed, against the target. */
export function measure(output: string, target: Target | null): { value: string | undefined; ok: boolean } {
  const { value, meets } = measured(stripVTControlCharacters(output), target);
  return { value, ok: target ? meets === true : value !== undefined };
}

/** A queue for each key: what is given under one key runs one after the other. */
export function inTurn() {
  const last = new Map<string, Promise<unknown>>();
  return <T>(key: string, work: () => Promise<T>): Promise<T> => {
    const mine = (last.get(key) ?? Promise.resolve()).then(work);
    // The next one waits for the end, whatever it is.
    last.set(key, mine.catch(() => {}));
    return mine;
  };
}
