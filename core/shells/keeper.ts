// The core's line to one process that keeps shells (`shells/`), which is started when it is asked for something.

import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ShellLine, ShellPlace } from '../../protocol/shells.ts';
import { dial, generation, noteIn, Pipe, socketIn, type Fault, type Lines, type Note, type Reply, type Wish } from '../../shells/socket.ts';
import { startOf } from '../programs.ts';
import { Refusal } from '../refusal.ts';

/** A computer with a lot to do takes its time; a start that fails says so at once. */
const startWithin = 30_000;
const mostStarts = 5;
/** Whoever has the shells answers at once; one that hangs does not. */
const helloWithin = 5_000;
/** What macOS allows; Linux has four more. */
const longestSocketPath = 103;
const statusOf: Record<string, number> = { 'no-shell': 404, 'no-folder': 404, ended: 409, busy: 409, running: 409, 'of-a-chat': 409, 'too-many': 409 };

interface Line {
  pipe: Pipe;
  /** What its process can do; one that does not say is the oldest. */
  generation: number;
  waiting: Map<number, { resolve(value: any): void; reject(error: Error): void }>;
}

/** Why the process of the shells did not start, by what it has written. `node-pty` brings its program along for the usual computers, and not for all: Alpine has another C library. */
export function whyNot(log: string): string {
  if (!/node-pty|pty\.node/.test(readFileSync(log, 'utf8'))) return `The process that keeps the shells does not start. ${log} says why.`;
  return `The terminal does not come ready-made for this computer. Install python3, make and g++, then install CinderTrack again with npm_config_build_from_source=true set. ${log} has the details.`;
}

export type Keeper = ReturnType<typeof keeperIn>;

/** `told`: its shells are others now. */
export function keeperIn(folder: string, told: () => void) {
  let line: Promise<Line> | null = null;
  /** Null until it has said so for the first time. */
  let known: ShellLine[] | null = null;
  let isLeaving = false;
  let count = 0;
  /** How many are on their way to ask, so that the process is not let go beneath them. */
  let asking = 0;

  function connect(): Promise<Line> {
    if (line) return line;
    const mine = reach();
    line = mine;
    mine.catch(() => {
      if (line === mine) line = null;
    });
    return mine;
  }

  async function reach(): Promise<Line> {
    if (Buffer.byteLength(socketIn(folder)) > longestSocketPath)
      throw new Refusal(500, 'long-path', `The path of the data folder is too long for shells: ${folder}`);
    const { pipe, generation } = (await tryToCall()) ?? (await startAndCall());
    const waiting: Line['waiting'] = new Map();
    const own: Line = { pipe, generation, waiting };
    await new Promise<void>((resolve, reject) => {
      pipe.hear = (said: Lines | Reply) => {
        if ('type' in said) {
          known = said.shells;
          told();
          resolve();
          return hangUpIfDone(own);
        }
        const { n, value, error } = said;
        const one = waiting.get(n);
        waiting.delete(n);
        if (error) one?.reject(refusalOf(error));
        else one?.resolve(value);
        hangUpIfDone(own);
      };
      pipe.gone = () => {
        const lost = new Refusal(503, 'shells-gone', 'The process that keeps the shells has stopped. Try again.');
        reject(lost);
        for (const one of waiting.values()) one.reject(lost);
        if (line && known?.length && !isLeaving) {
          line = null;
          // Those that ran are lost; a new process says so, by name.
          setTimeout(() => !isLeaving && connect().catch((error) => console.error('The shells cannot be reached:', error)), 1_000);
        } else line = null;
      };
      pipe.tell({ do: 'watch' });
    });
    return own;
  }

  /** The process goes once nobody is connected and no shell is left. It is only let go while nothing is asked of it. */
  function hangUpIfDone({ pipe, waiting }: Line): void {
    if (known?.length || waiting.size > 0 || asking > 0) return;
    line = null;
    pipe.gone = () => {};
    pipe.end();
  }

  async function call(): Promise<{ pipe: Pipe; token: string }> {
    const { token } = JSON.parse(readFileSync(noteIn(folder), 'utf8')) as Note;
    return { pipe: new Pipe(await dial(folder)), token };
  }

  /** Null: nobody is there, or it was just going. */
  async function tryToCall(): Promise<Omit<Line, 'waiting'> | null> {
    const called = await call().catch(() => null);
    if (!called) return null;
    const { pipe, token } = called;
    const its = await new Promise<number | null>((resolve) => {
      pipe.gone = () => resolve(null);
      pipe.hear = (first: { type: string; generation?: number }) => resolve(first.type === 'hello' ? (first.generation ?? 1) : null);
      pipe.tell({ token });
      setTimeout(() => resolve(null), helloWithin).unref();
    });
    if (its !== null) return { pipe, generation: its };
    pipe.gone = () => {};
    pipe.end();
    return null;
  }

  function startProcess(): { code: number | null } {
    const { node, file } = startOf('shells/main');
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const log = openSync(path.join(folder, 'log'), 'w', 0o600);
    // Neither a restart of the core nor the end of the window it was started in reaches it.
    const child = spawn(node, [file, folder], { cwd: homedir(), detached: true, stdio: ['ignore', log, log] });
    closeSync(log);
    const its = { code: null as number | null };
    child.on('error', () => (its.code = 1));
    child.on('exit', (code) => (its.code = code ?? 1));
    child.unref();
    return its;
  }

  async function startAndCall(): Promise<Omit<Line, 'waiting'>> {
    let started = startProcess();
    let starts = 1;
    for (const until = Date.now() + startWithin; Date.now() < until; await sleep(30)) {
      const { code } = started;
      const called = await tryToCall();
      if (called) return called;
      if (code) break;
      // It gave way to another one, which was just going itself. One that stays and does not answer is only asked again.
      if (code === 0 && starts++ < mostStarts) started = startProcess();
    }
    throw new Refusal(500, 'no-shells', whyNot(path.join(folder, 'log')));
  }

  /** Works on the line, and keeps the process for so long. */
  async function on<T>(work: (own: Line) => Promise<T>): Promise<T> {
    asking++;
    try {
      return await work(await connect());
    } finally {
      asking--;
      void line?.then(hangUpIfDone, () => {});
    }
  }

  const put = <T>({ pipe, waiting }: Line, wish: Wish) =>
    new Promise<T>((resolve, reject) => {
      const n = ++count;
      waiting.set(n, { resolve, reject });
      pipe.tell({ n, ...wish });
    });

  const hasAny = () => {
    try {
      return readdirSync(folder).some((file) => file.endsWith('.shell'));
    } catch {
      return false;
    }
  };

  return {
    /** The shells it has said last. */
    shells: () => known ?? [],
    /** It has some, and has not said which. */
    isUnheard: () => known === null && hasAny(),
    /** Knows its shells from now on. No process is started to hear that there are none. */
    async hear(): Promise<void> {
      if (line || hasAny()) await connect();
    },
    ask: <T>(wish: Wish): Promise<T> => on((own) => put<T>(own, wish)),
    /** Null: the process is of an earlier version, and takes no new ones. */
    open: (wish: Extract<Wish, { do: 'open' }>): Promise<ShellLine | null> => on(async (own) => (own.generation < generation ? null : put<ShellLine>(own, wish))),
    window: (id: string, after: ShellPlace | null, led?: boolean): Promise<Pipe> =>
      on(async () => {
        const { pipe, token } = await call();
        pipe.tell({ token, window: id, after, led });
        return pipe;
      }),
    leave(): void {
      isLeaving = true;
      void line?.then(({ pipe }) => pipe.end(), () => {});
    },
  };
}

export function refusalOf({ code, text }: Fault): Refusal {
  return new Refusal(statusOf[code] ?? 500, code, text);
}
