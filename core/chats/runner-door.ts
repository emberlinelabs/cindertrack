import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import type { Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

import { signal } from '../../adapters/processes.ts';
import { FromRunnerSchema, type FromRunner, type Printed, type Run, type RunnerCommand, type StartInput, type ToolAnswer, type ToRunner } from '../../protocol/commands.ts';
import { NumberedEventSchema, readAct, type NumberedEvent } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import type { Ended, StateFile } from '../../runner/life.ts';
import { readLog } from '../../runner/log.ts';
import { eachLine, reach, type StartFile } from '../../runner/socket.ts';
import { programAt, startOf } from '../programs.ts';

export type { Ended } from '../../runner/life.ts';

/** What a core hears of one runner. */
export interface Hearing {
  /**
   * In order and nothing twice. What comes back without throwing counts as kept; what throws is told again. So the rows and the last seq
   * belong into one transaction in here.
   */
  events(numbered: NumberedEvent[]): void;
  /** The line stands, for the first time or again. */
  here?(here: { pid: number; busy: boolean }): void;
  /** The runner and its agent are gone, and everything it wrote has been told. Now a new runner may go on, and the folder may go. */
  gone(ended: Ended): void;
  /** The agent uses a tool of ours. `gone`: nobody waits for the answer any more. `isAgain`: an earlier core was asked this already; null then: nobody knows what became of it. */
  call?(name: string, input: unknown, gone: AbortSignal, isAgain: boolean): Promise<ToolAnswer | null>;
  /** Another core has the runner now. Nothing more is heard here, and the folder is not ours any more. */
  takenOver?(): void;
}

export interface RunnerHandle {
  readonly folder: string;
  /**
   * Comes back when the runner has it on disk and carried out; the same id again is safe at any time. Rejects with a `RunnerError`: `gone`
   * means that it never reached the agent, `unknown` that the runner died over it and nobody knows; any other code is the runner's own.
   */
  do(id: string, command: RunnerCommand): Promise<void>;
  /** Everything up to here is in the database. */
  confirm(seq: number): void;
  /** False: there is no line, or no answer within 5 seconds; then the line is opened anew. */
  ping(): Promise<boolean>;
  /** What a command in the background has printed. Null: the agent does not tell, or the runner is from before and does not know the question. */
  printed(backgroundId: string, run: Run): Promise<Printed | null>;
  /** Ends the turn, the agent and the runner. Comes back when all are gone. */
  close(): Promise<void>;
  /** Lets go of a runner that goes on living, as a core does when it ends. */
  letGo(): void;
}

export interface FoundRunner {
  folder: string;
  input: StartInput;
  living: boolean;
  /** Another build began it: it has the tools and words of that one until it ends. */
  isOfOtherBuild: boolean;
}

export class RunnerError extends Error {
  code: string;
  constructor(code: string, text: string) {
    super(text);
    this.code = code;
  }
}

const LONGEST_WAIT = 5_000;
/** A runner from before says nothing to this question, and somebody waits for the answer. */
const LONGEST_LOOK = 3_000;

/** Begins a runner in a new folder under `runs`. It lives on when this process ends. `timing` is for tests. */
export async function startRunner(runs: string, input: StartInput, hearing: Hearing, timing: Pick<StartFile, 'restMs' | 'graceMs' | 'awake'> = {}): Promise<RunnerHandle> {
  const { node, file } = startOf('runner/main');
  const folder = path.join(runs, newId());
  const start: StartFile = { token: randomBytes(24).toString('base64url'), input, program: file, ...timing };
  if (process.platform === 'win32') start.pipe = `\\\\.\\pipe\\cindertrack-${randomBytes(16).toString('hex')}`;
  fs.mkdirSync(runs, { recursive: true, mode: 0o700 });
  fs.mkdirSync(folder, { mode: 0o700 });
  // Whole or not at all: `findRunners` takes a folder without it for nobody's.
  fs.writeFileSync(path.join(folder, 'start.json.new'), JSON.stringify(start), { mode: 0o600 });
  fs.renameSync(path.join(folder, 'start.json.new'), path.join(folder, 'start.json'));

  const out = fs.openSync(path.join(folder, 'runner.txt'), 'a', 0o600);
  try {
    const child = spawn(node, [file, folder], { cwd: folder, env: input.environment, detached: true, stdio: ['ignore', out, out], windowsHide: true });
    await once(child, 'spawn');
    child.unref();
    return hold(folder, start, 0, hearing, child);
  } catch (error) {
    forgetRunner(folder);
    throw error;
  } finally {
    fs.closeSync(out);
  }
}

/** Takes up a runner that was begun earlier, living or not: what it wrote after `after` is told, then what comes, then that it is gone. */
export function openRunner(folder: string, after: number, hearing: Hearing): RunnerHandle {
  const start = readJson<StartFile>(folder, 'start.json');
  if (!start) throw new RunnerError('no-runner', `There is no runner in ${folder}`);
  return hold(folder, start, after, hearing);
}

export async function findRunners(runs: string): Promise<FoundRunner[]> {
  const names = fs.existsSync(runs) ? fs.readdirSync(runs) : [];
  const found = await Promise.all(names.map(async (name) => {
    const folder = path.join(runs, name);
    const start = readJson<StartFile>(folder, 'start.json');
    if (!start) return [];
    // One that is there but cannot be reached right now is no dead one.
    const line = await reach(folder, start).catch(() => undefined);
    line?.destroy();
    return [{ folder, input: start.input, living: line !== null, isOfOtherBuild: start.program !== programAt('runner/main') }];
  }));
  return found.flat();
}

/** Removes the folder of a runner that is gone. */
export function forgetRunner(folder: string): void {
  fs.rmSync(folder, { recursive: true, force: true });
}

function hold(folder: string, start: StartFile, after: number, hearing: Hearing, child?: ChildProcess): RunnerHandle {
  const graceMs = start.graceMs ?? 5_000;
  let line: Socket | null = null;
  /** Null while there is something to hold on to. Then the code for commands that come too late. */
  let over: 'gone' | 'taken-over' | 'let-go' | null = null;
  let closing = false;
  let givenUp = false;
  let tries = 0;
  let timer: NodeJS.Timeout | undefined;
  const orders = new Map<string, { command: RunnerCommand; promise: Promise<void>; settle(error?: RunnerError): void }>();
  const pings = new Map<string, (answered: boolean) => void>();
  const looks = new Map<string, (printed: Printed | null) => void>();
  /** What the agent does with our tools, until its answer is on its way. */
  const calls = new Map<string, { gone: AbortController; answer: Promise<ToolAnswer | null> }>();
  let finish = () => {};
  const finished = new Promise<void>((resolve) => (finish = resolve));

  const send = (frame: ToRunner) => void line?.write(`${JSON.stringify(frame)}\n`);
  const settle = (id: string, error?: RunnerError) => {
    orders.get(id)?.settle(error);
    orders.delete(id);
  };
  const end = (how: NonNullable<typeof over>) => {
    over = how;
    clearTimeout(timer);
    line?.destroy();
    for (const { gone } of calls.values()) gone.abort();
    if (how === 'gone') askTheFile();
    else for (const id of [...orders.keys()]) settle(id, new RunnerError(how, 'This runner is not held here any more'));
    finish();
  };
  /** After its end the file knows what became of each command. */
  const askTheFile = () => {
    if (!orders.size) return;
    for (const written of readLog(folder, 0)) {
      if ('did' in written) settle(written.did, written.error && new RunnerError(written.error.code, written.error.text));
    }
    for (const written of readLog(folder, 0)) {
      if ('doing' in written) settle(written.doing, new RunnerError('unknown', 'The runner died while the agent was given this'));
    }
    for (const id of [...orders.keys()]) settle(id, new RunnerError('gone', 'The runner was gone before the agent was given this'));
  };

  const answerCall = async ({ id, name, input, again }: Extract<FromRunner, { type: 'call' }>) => {
    if (!calls.has(id)) {
      if (!hearing.call) return send({ type: 'called', id, answer: null });
      const gone = new AbortController();
      calls.set(id, { gone, answer: hearing.call(name, input, gone.signal, again).catch((error) => {
        console.error(`The tool ${name} failed:`, error);
        return { ok: false, text: 'CinderTrack could not do this. Go on without it and tell the person.' };
      }) });
    }
    const answer = await calls.get(id)!.answer;
    // Without a line it is kept: the runner asks for it again over the next one.
    if (!line) return;
    send({ type: 'called', id, answer });
    calls.delete(id);
  };

  const deliver = (numbered: NumberedEvent[]) => {
    let last = after;
    const fresh = numbered.filter((one) => one.seq > last && (last = one.seq));
    if (!fresh.length || over) return;
    hearing.events(fresh);
    after = last;
    tries = 0;
  };
  const hear = (texts: string[]) => {
    let together: NumberedEvent[] = [];
    for (const text of texts) {
      const frame = readFrame(text);
      if (frame?.type === 'event') {
        together.push(frame.numbered);
        continue;
      }
      deliver(together);
      together = [];
      if (over || !frame) continue;
      if (frame.type === 'here') hearing.here?.({ pid: frame.pid, busy: frame.busy });
      if (frame.type === 'done') settle(frame.id, frame.error && new RunnerError(frame.error.code, frame.error.text));
      if (frame.type === 'pong') pings.get(frame.id)?.(true);
      if (frame.type === 'printed') looks.get(frame.id)?.(frame.printed);
      if (frame.type === 'call') void answerCall(frame);
      if (frame.type === 'hung-up') calls.get(frame.id)?.gone.abort();
      if (frame.type === 'cut') {
        end('taken-over');
        hearing.takenOver?.();
      }
    }
    deliver(together);
  };

  const again = (longest = LONGEST_WAIT) => {
    clearTimeout(timer);
    if (!over) timer = setTimeout(tryIt, Math.min(10 * 2 ** tries++, longest));
  };
  const tryIt = () => void connect().catch((error) => {
    console.error(error);
    again();
  });
  const talk = (socket: Socket) => {
    line = socket;
    socket.on('error', () => { /* 'close' follows */ });
    socket.on('close', () => {
      line = null;
      for (const answer of [...pings.values()]) answer(false);
      for (const answer of [...looks.values()]) answer(null);
      again();
    });
    eachLine(socket, (texts) => {
      try {
        hear(texts);
      } catch (error) {
        // Not kept: with a new line it is told again.
        console.error(error);
        socket.destroy();
      }
    });
    send({ type: 'attach', token: start.token, after });
    for (const [id, { command }] of orders) send({ type: 'do', id, command });
    if (closing) send({ type: 'close' });
  };
  const connect = async (): Promise<void> => {
    const socket = await reach(folder, start);
    if (over) return void socket?.destroy();
    if (socket) return talk(socket);
    // It is about to be born, or in its last moments. A first message waits for it, so look often.
    if (child && child.exitCode === null && child.signalCode === null) return again(50);

    const state = readJson<StateFile>(folder, 'state.json');
    // One that this process has begun itself and seen die needs no word on the disk, which may be full.
    if (!state && !givenUp && !child) {
      // Whoever comes to life from now on finds this and leaves. Who did so just before is found by looking once more.
      givenUp = true;
      fs.writeFileSync(path.join(folder, 'given-up'), '', { mode: 0o600 });
      return connect();
    }
    if (state) await endAgentOf(folder, state, graceMs);
    let together: NumberedEvent[] = [];
    for (const written of readLog(folder, after)) {
      const numbered = 'seq' in written ? readNumbered(written) : null;
      if (numbered && together.push(numbered) < 500) continue;
      deliver(together);
      together = [];
      await pause(0);
      if (over) return;
    }
    deliver(together);
    if (over) return;
    end('gone');
    hearing.gone(state?.ended ?? { why: state ? 'lost' : 'never-began', at: Date.now(), ...lastOutput(folder) });
  };
  tryIt();

  return {
    folder,
    do(id, command) {
      const known = orders.get(id);
      if (known) return known.promise;
      let settleIt = (_error?: RunnerError) => {};
      const promise = new Promise<void>((resolve, reject) => (settleIt = (error) => (error ? reject(error) : resolve())));
      orders.set(id, { command, promise, settle: settleIt });
      if (over === 'gone') askTheFile();
      else if (over) settle(id, new RunnerError(over, 'This runner is not held here any more'));
      else send({ type: 'do', id, command });
      return promise;
    },
    confirm: (seq) => send({ type: 'confirm', seq }),
    async ping() {
      const asked = line;
      if (!asked || over) return false;
      const id = newId();
      let limit: NodeJS.Timeout | undefined;
      const answered = await new Promise<boolean>((resolve) => {
        pings.set(id, resolve);
        limit = setTimeout(() => resolve(false), LONGEST_WAIT);
        send({ type: 'ping', id });
      });
      clearTimeout(limit);
      pings.delete(id);
      if (!answered) asked.destroy();
      return answered;
    },
    async printed(backgroundId, run) {
      if (!line || over) return null;
      const id = newId();
      let limit: NodeJS.Timeout | undefined;
      const printed = await new Promise<Printed | null>((resolve) => {
        looks.set(id, resolve);
        limit = setTimeout(() => resolve(null), LONGEST_LOOK);
        send({ type: 'printed', id, backgroundId, run });
      });
      clearTimeout(limit);
      looks.delete(id);
      return printed;
    },
    async close() {
      if (over) return;
      if (!closing) send({ type: 'close' });
      closing = true;
      const limit = setTimeout(() => {
        const pid = readJson<StateFile>(folder, 'state.json')?.pid;
        // As long as the line stands, the process at its other end lives and its number is its own.
        if (line && pid) signal(-pid, 'SIGKILL');
        else child?.kill('SIGKILL');
      }, 2 * graceMs);
      await finished;
      clearTimeout(limit);
    },
    letGo: () => { if (!over) end('let-go'); },
  };
}

function readFrame(text: string): FromRunner | null {
  const value = JSON.parse(text);
  if (value?.type === 'event') {
    const numbered = readNumbered(value.numbered);
    return numbered && { type: 'event', numbered };
  }
  return FromRunnerSchema.safeParse(value).data ?? null;
}

/** A runner may be older or newer than this core. An act it does not know becomes `other`; an event of a type it does not know is left out. */
function readNumbered(value: unknown): NumberedEvent | null {
  const read = NumberedEventSchema.safeParse(value);
  if (read.success) return read.data;
  const { seq, at, event } = value as { seq: number; at: number; event?: { type?: string; act?: unknown } };
  if (event?.type !== 'act') return null;
  return NumberedEventSchema.safeParse({ seq, at, event: { ...event, act: readAct(event.act) } }).data ?? null;
}

function readJson<T>(folder: string, name: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(folder, name), 'utf8'));
  } catch {
    return null;
  }
}

/** The end of what a runner said that never told why it went. */
function lastOutput(folder: string): Pick<Ended, 'error'> {
  try {
    const text = fs.readFileSync(path.join(folder, 'runner.txt'), 'utf8').slice(-2_000).trim();
    return text ? { error: { code: 'runner-died', text } } : {};
  } catch {
    return {};
  }
}

/** Two agents may not work on one chat: what a dead runner has left running ends before anybody hears that it is gone. */
async function endAgentOf(folder: string, state: StateFile, graceMs: number): Promise<void> {
  const group = -state.pid;
  if (process.platform === 'win32' || !signal(group, 0)) return;
  // Since the machine began anew the numbers are others.
  if (state.began < Date.now() - os.uptime() * 1_000) return;
  // If the number of the runner is alive, it is another program's, unless its command names this folder. A number is not given to another as
  // long as anybody of its old group lives, so then there is nothing left to end.
  const leader = spawnSync('ps', ['-ww', '-o', 'stat=,command=', '-p', String(state.pid)], { encoding: 'utf8' }).stdout?.trim();
  if (leader && !leader.startsWith('Z') && !leader.includes(path.basename(folder))) return;
  // A runner that lives without its socket needs its own grace first.
  for (const [name, ms] of [['SIGTERM', graceMs + 1_000], ['SIGKILL', 2_000]] as const) {
    signal(group, name);
    for (const until = Date.now() + ms; signal(group, 0) && Date.now() < until; ) await pause(20);
    if (!signal(group, 0)) return;
  }
}
