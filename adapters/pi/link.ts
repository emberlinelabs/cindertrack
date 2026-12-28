import type { Fence } from '../../protocol/commands.ts';
import { behind } from '../fence.ts';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { setTimeout as pause } from 'node:timers/promises';

import { endWithAllBelow, processesBelow, signal } from '../processes.ts';
import { checkKeys } from './own.ts';
import { readRecords, writeRecord, type JsonRecord } from './wire.ts';

/** One running `pi --mode rpc`, or one of its kin: requests with their answers, everything else as it comes, and its end. */

export const trouble = (code: string, text: string) => Object.assign(new Error(text), { code });

export interface Link {
  /**
   * The `data` of Pi's answer. Rejects with Pi's own words, or with the code `no-answer` when none came in time. `atOnce` gets it before the
   * next record is read, which may lie in the same piece of the stream. A command may bring its own `id`.
   */
  ask(command: JsonRecord, limitMs?: number, atOnce?: (data: any) => void): Promise<any>;
  /** What wants no answer. */
  tell(record: JsonRecord): void;
  /** The last of what Pi printed beside its protocol. */
  printed(): string;
  /** Remembers which processes run below Pi, or that none does: once Pi is dead nobody could tell whose they were. */
  noteCommands(anyRuns: boolean): void;
  /** Resolves when Pi is gone and its last words are in. */
  gone: Promise<void>;
  /** Lets Pi finish and save; kills it when it takes too long. */
  end(): Promise<void>;
  kill(): Promise<void>;
}

export interface LinkStart {
  path: string;
  args: string[];
  folder: string;
  environment: NodeJS.ProcessEnv;
  fence?: Fence;
  hear?: (record: JsonRecord) => void;
}
/** What one of its kin does otherwise. */
interface Otherwise {
  /** Stands between the lines and whoever takes them. */
  through?: (take: (record: JsonRecord) => void) => (record: JsonRecord) => void;
  /** Whoever kills it leaves alone what runs below it. */
  isKilledAlone?: true;
}

export function startPi(start: LinkStart): Link {
  if (existsSync(start.folder)) checkKeys(start.environment, start.fence !== undefined);
  return startRpc('Pi', start);
}

export function startRpc(label: string, { path, args, folder, environment, fence, hear }: LinkStart, { through = (take) => take, isKilledAlone }: Otherwise = {}): Link {
  if (!existsSync(folder)) throw trouble('no-folder', `There is no folder ${folder}`);
  const its = { program: path, words: ['--mode', 'rpc', ...args] };
  const { program, words } = fence ? behind(fence, its.program, its.words) : its;
  const child = spawn(program, words, { cwd: folder, env: environment, stdio: 'pipe' });
  const waiting = new Map<string, { resolve(data: unknown): void; reject(error: Error): void }>();
  let count = 0;
  let printed = '';
  let commands: number[] = [];
  let isGone = false;

  child.stderr.setEncoding('utf8').on('data', (text: string) => (printed = (printed + text).slice(-4000)));
  // A pipe that breaks tells nothing that the end of the process does not tell.
  child.stdin.on('error', () => {});
  readRecords(child.stdout, through((record) => {
    if (record.type !== 'response') return hear?.(record);
    const asked = waiting.get(String(record.id));
    waiting.delete(String(record.id));
    if (record.success === true) asked?.resolve(record.data);
    else asked?.reject(trouble('refused', String(record.error)));
  }));

  const gone = (async () => {
    const closed = once(child, 'close').catch(() => {});
    await once(child, 'exit').catch((error) => (printed += String(error)));
    // The last words can come after the exit; a process that Pi left behind may hold the pipes for ever.
    await Promise.race([closed, pause(75)]);
    isGone = true;
    for (const pid of commands.flatMap((command) => [...processesBelow(command), command])) signal(pid, 'SIGKILL');
    for (const { reject } of waiting.values()) reject(trouble('ended', `${label} ended${lastWords(printed)}`));
    waiting.clear();
  })();

  return {
    gone,
    printed: () => printed,
    async ask(command, limitMs, atOnce) {
      if (isGone) throw trouble('ended', `${label} ended${lastWords(printed)}`);
      const id = String(command.id ?? ++count);
      const answer = Promise.withResolvers<unknown>();
      waiting.set(id, { reject: answer.reject, resolve: (data) => { atOnce?.(data); answer.resolve(data); } });
      const timer = limitMs && setTimeout(() => {
        waiting.delete(id);
        answer.reject(trouble('no-answer', `${label} did not answer "${command.type}" within ${limitMs / 1000} s`));
      }, limitMs);
      // When the pipe is closed `gone` refuses it.
      writeRecord(child.stdin, { id, ...command }).catch(() => {});
      return answer.promise.finally(() => clearTimeout(timer || undefined));
    },
    tell: (record) => void writeRecord(child.stdin, record).catch(() => {}),
    noteCommands: (anyRuns) => {
      commands = anyRuns && child.pid ? processesBelow(child.pid) : [];
    },
    async end() {
      child.stdin.end();
      const inTime = await Promise.race([gone.then(() => true), pause(5000, false, { ref: false })]);
      if (!inTime) await this.kill();
    },
    async kill() {
      if (isKilledAlone) child.kill('SIGKILL');
      else await endWithAllBelow(child);
      await gone;
    },
  };
}

/** The first sentence Pi printed is the reason; what follows it is advice or a stack. */
export const lastWords = (printed: string) => (printed.trim() ? `: ${printed.trim().split('\n')[0]}` : '');
