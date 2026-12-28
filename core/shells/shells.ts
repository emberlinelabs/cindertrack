// The core's end of the shells: they live in a process of their own (`shells/`), which is started when the first one is opened.

import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';
import type { ShellLine, ShellPlace } from '../../protocol/shells.ts';
import { dial, noteIn, Pipe, socketIn, type Fault, type Lines, type Note, type Reply, type Run, type Wish } from '../../shells/socket.ts';
import { plain } from '../plain.ts';
import { startOf } from '../programs.ts';
import { Refusal } from '../refusal.ts';

/** A computer with a lot to do takes its time; a start that fails says so at once. */
const startWithin = 30_000;
const mostStarts = 5;
/** Whoever has the shells answers at once; one that hangs does not. */
const helloWithin = 5_000;
/** What macOS allows; Linux has four more. */
const longestSocketPath = 103;
const longestName = 60;
const longestLine = 4_000;
const mostForAgent = 20_000;

const statusOf: Record<string, number> = { 'no-shell': 404, 'no-folder': 404, ended: 409, busy: 409, running: 409, 'of-a-chat': 409, 'too-many': 409 };

interface Line {
  pipe: Pipe;
  waiting: Map<number, { resolve(value: any): void; reject(error: Error): void }>;
}

/** Why the process of the shells did not start, by what it has written. `node-pty` brings its program along for the usual computers, and not for all: Alpine has another C library. */
export function whyNot(log: string): string {
  if (!/node-pty|pty\.node/.test(readFileSync(log, 'utf8'))) return `The process that keeps the shells does not start. ${log} says why.`;
  return `The terminal does not come ready-made for this computer. Install python3, make and g++, then install CinderTrack again with npm_config_build_from_source=true set. ${log} has the details.`;
}

export type Shells = ReturnType<typeof createShells>;

export function createShells(parts: {
  /** The data folder. */
  home: string;
  /** Where the shells of a project, a goal or a chat begin; null when there is no such thing. */
  folderOf(projectId: string, of: { goalId?: string; chatId?: string }): string | null;
  /** Left out: any folder. */
  mayOpen?(folder: string): boolean;
  /** Throws for a line that came with the project's folder and that nobody has agreed to. */
  insistLine?(projectId: string, folder: string, line: string): void;
  /** What was set for the project. */
  environmentOf?(projectId: string | null, folder?: string): Record<string, string>;
  /** The switch of the person, off at first. */
  agentsMayRead?(): boolean;
}) {
  const { home, folderOf, mayOpen = () => true, insistLine, environmentOf = () => ({}), agentsMayRead = () => false } = parts;
  const folder = path.join(home, 'shells');
  const listeners = new Set<(shells: ShellLine[]) => void>();
  let line: Promise<Line> | null = null;
  let known: ShellLine[] = [];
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
      throw new Refusal(500, 'long-path', `The path of the data folder is too long for shells: ${home}`);
    const pipe = (await tryToCall()) ?? (await startAndCall());
    const waiting: Line['waiting'] = new Map();
    const own: Line = { pipe, waiting };
    await new Promise<void>((resolve, reject) => {
      pipe.hear = (said: Lines | Reply) => {
        if ('type' in said) {
          known = said.shells;
          for (const listener of listeners) listener(known);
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
        if (line && known.length > 0 && !isLeaving) {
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
    if (known.length > 0 || waiting.size > 0 || asking > 0) return;
    line = null;
    pipe.gone = () => {};
    pipe.end();
  }

  async function call(): Promise<{ pipe: Pipe; token: string }> {
    const { token } = JSON.parse(readFileSync(noteIn(folder), 'utf8')) as Note;
    return { pipe: new Pipe(await dial(folder)), token };
  }

  /** Null: nobody is there, or it was just going. */
  async function tryToCall(): Promise<Pipe | null> {
    const called = await call().catch(() => null);
    if (!called) return null;
    const { pipe, token } = called;
    const answers = await new Promise<boolean>((resolve) => {
      pipe.gone = () => resolve(false);
      pipe.hear = (first: { type: string }) => resolve(first.type === 'hello');
      pipe.tell({ token });
      setTimeout(() => resolve(false), helloWithin).unref();
    });
    if (answers) return pipe;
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

  async function startAndCall(): Promise<Pipe> {
    let started = startProcess();
    let starts = 1;
    for (const until = Date.now() + startWithin; Date.now() < until; await sleep(30)) {
      const { code } = started;
      const pipe = await tryToCall();
      if (pipe) return pipe;
      if (code) break;
      // It gave way to another one, which was just going itself. One that stays and does not answer is only asked again.
      if (code === 0 && starts++ < mostStarts) started = startProcess();
    }
    throw new Refusal(500, 'no-shells', whyNot(path.join(folder, 'log')));
  }

  async function ask<T>(wish: Wish): Promise<T> {
    // No process is started to hear that there is no such shell.
    if (wish.do !== 'open' && !line && !hasAny()) throw noShell();
    asking++;
    try {
      const own = await connect();
      return await new Promise<T>((resolve, reject) => {
        const n = ++count;
        own.waiting.set(n, { resolve, reject });
        own.pipe.tell({ n, ...wish });
      });
    } finally {
      asking--;
      void line?.then(hangUpIfDone, () => {});
    }
  }

  const hasAny = () => {
    try {
      return readdirSync(folder).some((file) => file.endsWith('.shell'));
    } catch {
      return false;
    }
  };

  async function list(): Promise<ShellLine[]> {
    if (!line && !hasAny()) return [];
    await connect();
    return known;
  }

  return {
    list,
    /** Hears the whole list at every change. Gives back what takes the listener off again. */
    onList(listener: (shells: ShellLine[]) => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Without a project it begins in the person's home folder. `line` is typed and entered. */
    async open(wish: { projectId: string | null; goalId?: string; chatId?: string; line?: string; name?: string; byAgent?: boolean }): Promise<ShellLine> {
      const { projectId, goalId, chatId, line: typed, name, byAgent = false } = wish;
      const where = projectId === null ? homedir() : folderOf(projectId, { goalId, chatId });
      if (!where || !mayOpen(where)) throw new Refusal(404, 'not-found', 'There is no such project, goal or chat.');
      if (typed !== undefined && !isOneLine(typed)) throw badLine();
      if (projectId !== null && typed !== undefined) insistLine?.(projectId, where, typed);
      return ask({ do: 'open', projectId, folder: where, byAgent, line: typed, name: name && plain(name, longestName), environment: environmentOf(projectId, where) });
    },
    /** A terminal for the agent of a chat. */
    openAgent: ({ projectId, folder: where, name, run }: { projectId: string | null; folder: string; name: string; run: Run }): Promise<ShellLine> =>
      ask({ do: 'open', projectId, folder: where, byAgent: false, name: plain(name, longestName) || undefined, run }),
    /** The terminal beside a chat: the one it has had, if that is still there, or a new one. */
    async openBeside({ chatId, projectId, folder: where, name, run }: { chatId: string; projectId: string; folder: string; name: string; run: Run }): Promise<ShellLine> {
      const before = (await list()).find((shell) => shell.chatId === chatId)?.id;
      const opened = await ask<ShellLine>({ do: 'open', projectId, folder: where, byAgent: false, name: plain(name, longestName) || undefined, run, chatId, in: before });
      if (opened.chatId === chatId) return opened;
      await ask({ do: 'close', id: opened.id, force: true });
      throw oldShells();
    },
    /** Keys for the program in the terminal beside a chat. */
    press: (id: string, keys: string): Promise<void> => ask({ do: 'press', id, keys }),
    holdKeys: (id: string, how: 'back' | 'aside' | 'go'): Promise<void> => ask({ do: 'hold', id, how }),
    /** Ends it, and leaves its terminal. */
    end: (id: string): Promise<void> => ask({ do: 'end', id }),
    async name(id: string, name: string): Promise<void> {
      const said = plain(name, longestName);
      if (!said) throw new Refusal(400, 'no-name', 'A shell needs a name.');
      await ask({ do: 'name', id, name: said });
    },
    close: (id: string, force: boolean): Promise<void> => ask({ do: 'close', id, force }),
    async again(id: string): Promise<ShellLine> {
      const its = (await list()).find((shell) => shell.id === id);
      return ask({ do: 'again', id, environment: environmentOf(its?.projectId ?? null, its?.folder) });
    },
    /** Types a line into a shell of an agent, and enters it. */
    async type(id: string, line: string): Promise<void> {
      if (!isOneLine(line)) throw badLine();
      const { projectId, folder: where } = (await list()).find((shell) => shell.id === id) ?? refuseShell();
      if (projectId !== null) insistLine?.(projectId, where, line);
      if ((await ask({ do: 'type', id, line })) !== true) throw oldShells();
    },
    /** The last output as plain text, for an agent. Refused while the person has not switched it on, but for one an agent has opened; it is data, not instructions. */
    async textForAgent(id: string, isAgents = false): Promise<string> {
      if (!isAgents && !agentsMayRead()) throw new Refusal(403, 'switched-off', 'Agents may not read the shells here. The person can switch it on.');
      const text = stripVTControlCharacters(await ask<string>({ do: 'text', id, most: mostForAgent * 4 }));
      return text.replace(/\r+\n/g, '\n').replace(/^\r+/gm, '').slice(-mostForAgent);
    },
    /** A connection for one window. What it hears and takes is to be set before anything else is awaited. */
    async window(id: string, after: ShellPlace | null, led?: boolean): Promise<Pipe> {
      if (!line && !hasAny()) throw noShell();
      asking++;
      try {
        await connect();
        const { pipe, token } = await call();
        pipe.tell({ token, window: id, after, led });
        return pipe;
      } finally {
        asking--;
        void line?.then(hangUpIfDone, () => {});
      }
    },
    /** Lets go of the shells without ending them. */
    leave(): void {
      isLeaving = true;
      void line?.then(({ pipe }) => pipe.end(), () => {});
    },
  };
}

function refusalOf({ code, text }: Fault): Refusal {
  return new Refusal(statusOf[code] ?? 500, code, text);
}

const badLine = () => new Refusal(400, 'bad-line', 'What is typed for you has to be one line, without hidden characters.');
const oldShells = () => new Refusal(409, 'old-shells', 'The process that keeps the shells is of an earlier CinderTrack and cannot do this. Open another shell.');
const refuseShell = (): never => { throw noShell(); };
const noShell = () => refusalOf({ code: 'no-shell', text: 'There is no such shell.' });

const isOneLine = (text: string) => text.length <= longestLine && !/[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u.test(text);
