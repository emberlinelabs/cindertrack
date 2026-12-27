import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { RequestError } from '@agentclientprotocol/sdk';

import type { Closed } from '../../protocol/commands.ts';
import { newId } from '../../protocol/ids.ts';
import { closedWords, isClosed } from '../closed.ts';
import { isGuarded, realPlace } from '../guarded.ts';
import { endWithAllBelow } from '../processes.ts';
import { diffOf } from './acts.ts';
import type { Asking } from './asking.ts';
import { isWithin } from './asks.ts';
import type { Fields } from './profile.ts';

/** What we do for an agent that has no hands of its own: files and terminals, in the chat's folders and nowhere else. */
export interface Hands {
  /** Null: this is no request for a file or a terminal. */
  serve(method: string, params: Fields): Promise<unknown> | null;
  textOf(terminalId: string): string;
  pidOf(terminalId: string): number | undefined;
  /** Ends what still runs. `keep`: these were put into the background. */
  endAll(keep?: ReadonlySet<string>): Promise<void>;
  end(terminalId: string): Promise<void>;
}

interface Terminal {
  child: ChildProcess;
  text: Buffer;
  isCut: boolean;
  over: Promise<{ exitCode: number | null; signal: string | null }>;
  ended: { exitCode: number | null; signal: string | null } | null;
}

const most = 1024 * 1024;

export function openHands(folders: readonly string[], environment: NodeJS.ProcessEnv, closed: readonly Closed[], may: Asking['may']): Hands {
  const real = folders.map((folder) => realPlace(folder) ?? folder);
  const terminals = new Map<string, Terminal>();

  const placeOf = (given: unknown): string => {
    if (typeof given !== 'string' || !path.isAbsolute(given)) throw RequestError.invalidParams(undefined, 'an absolute path is needed');
    const place = realPlace(path.resolve(given));
    if (place === null || !real.some((folder) => isWithin(folder, place))) throw RequestError.invalidParams(undefined, `${given} is outside the folders of this chat`);
    if (isClosed(closed, place)) throw new RequestError(-32000, closedWords);
    return place;
  };
  const ask: (...what: Parameters<Asking['may']>) => Promise<void> = async (...what) => {
    if (!(await may(...what))) throw new RequestError(-32000, 'The person does not allow this');
  };
  const terminalOf = ({ terminalId }: Fields): Terminal => {
    const terminal = terminals.get(String(terminalId));
    if (!terminal) throw RequestError.invalidParams(undefined, `there is no terminal ${String(terminalId)}`);
    return terminal;
  };

  const read = async ({ path: given, line, limit }: Fields) => {
    const place = placeOf(given);
    const text = await readFile(place, 'utf8').catch((error: NodeJS.ErrnoException) => {
      throw error.code === 'ENOENT' ? RequestError.resourceNotFound(String(given)) : new RequestError(-32603, error.message);
    });
    if (typeof line !== 'number' && typeof limit !== 'number') return { content: text };
    const from = Math.max(0, (typeof line === 'number' ? line : 1) - 1);
    return { content: text.split('\n').slice(from, typeof limit === 'number' ? from + limit : undefined).join('\n') };
  };
  const write = async ({ path: given, content }: Fields) => {
    const place = placeOf(given);
    if (typeof content !== 'string') throw RequestError.invalidParams(undefined, 'content is needed');
    const old = await readFile(place, 'utf8').catch(() => null);
    const guarded = real.some((folder) => isWithin(folder, place) && isGuarded(path.relative(folder, place)));
    // Whoever is asked about one of these sees where it leads, not the link that leads there.
    await ask({ kind: 'change', files: [{ path: guarded ? place : String(given), how: old === null ? 'new' : 'edit', ...diffOf(old ?? '', content) }] }, { guarded });
    // Looked at again: a link may have been put there while the person was thinking.
    if (placeOf(given) !== place) throw new RequestError(-32000, `${String(given)} leads somewhere else now`);
    await mkdir(path.dirname(place), { recursive: true });
    await writeFile(place, content);
    return {};
  };
  const create = async ({ command, args, env, cwd, outputByteLimit }: Fields) => {
    if (typeof command !== 'string' || !command) throw RequestError.invalidParams(undefined, 'a command is needed');
    const folder = cwd === undefined || cwd === null ? real[0]! : placeOf(cwd);
    const words = Array.isArray(args) ? args.map(String) : [];
    const extra = Array.isArray(env) ? Object.fromEntries((env as Fields[]).map(({ name, value }) => [String(name), String(value)])) : {};
    await ask({ kind: 'run', command: [command, ...words].join(' '), folder }, { env: extra });
    const room = typeof outputByteLimit === 'number' ? Math.min(outputByteLimit, most) : most;
    // Some agents give the whole line as the command.
    const child = spawn(command, words, { cwd: folder, env: { ...environment, ...extra }, shell: !words.length && /\s/.test(command), stdio: ['ignore', 'pipe', 'pipe'] });
    const id = newId();
    const terminal: Terminal = {
      child, text: Buffer.alloc(0), isCut: false, ended: null,
      over: new Promise((resolve) => {
        const end = (exitCode: number | null, name: string | null) => {
          terminal.ended ??= { exitCode, signal: name };
          resolve(terminal.ended);
        };
        child.once('exit', end);
        child.once('error', (error) => {
          take(Buffer.from(error.message));
          end(127, null);
        });
      }),
    };
    const take = (piece: Buffer) => {
      const whole = Buffer.concat([terminal.text, piece]);
      let from = Math.max(0, whole.length - room);
      if (from) terminal.isCut = true;
      // Not in the middle of a letter.
      while (from && from < whole.length && (whole[from]! & 0xc0) === 0x80) from += 1;
      terminal.text = whole.subarray(from);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    terminals.set(id, terminal);
    return { terminalId: id };
  };

  const work: Record<string, (params: Fields) => Promise<unknown>> = {
    'fs/read_text_file': read,
    'fs/write_text_file': write,
    'terminal/create': create,
    'terminal/output': async (params) => {
      const { text, isCut, ended } = terminalOf(params);
      return { output: text.toString('utf8'), truncated: isCut, ...(ended && { exitStatus: ended }) };
    },
    'terminal/wait_for_exit': async (params) => terminalOf(params).over,
    'terminal/kill': async (params) => {
      await endWithAllBelow(terminalOf(params).child);
      return {};
    },
    'terminal/release': async (params) => {
      const { child } = terminalOf(params);
      // Its words stay until the turn is over: what the agent tells of the call afterwards names them.
      await endWithAllBelow(child);
      return {};
    },
  };
  return {
    serve: (method, params) => (Object.hasOwn(work, method) ? work[method]!(params) : null),
    textOf: (terminalId) => terminals.get(terminalId)?.text.toString('utf8') ?? '',
    pidOf: (terminalId) => terminals.get(terminalId)?.child.pid,
    async endAll(keep) {
      const its = [...terminals].filter(([id]) => !keep?.has(id));
      // At once: until its program has gone, the next turn would still find it.
      for (const [id] of its) terminals.delete(id);
      await Promise.all(its.map(([, { child }]) => endWithAllBelow(child)));
    },
    async end(terminalId) {
      const terminal = terminals.get(terminalId);
      if (terminal) await endWithAllBelow(terminal.child);
    },
  };
}
