import fs from 'node:fs';
import path from 'node:path';

import type { AgentEvent, NumberedEvent } from '../protocol/events.ts';

export interface Trouble {
  code: string;
  text: string;
}
/** `doing` stands before the agent is given a command, `did` once it is over: after a crash one without the other means nobody knows. */
export type CommandLine = { doing: string } | { did: string; error?: Trouble };
export type Line = NumberedEvent | CommandLine;

export interface Log {
  /** The number of the last event, 0 when there is none. */
  readonly last: number;
  /** Comes back once the line is written, or throws with the code of the disk; then the file is as it was. */
  add(event: AgentEvent): number;
  note(line: CommandLine): void;
  /** All lines after the event `after`. At the end it says so, and goes on when it is asked again once more is written. */
  read(after: number): IterableIterator<Line>;
  /** Frees what was kept back for the last words of a full disk. */
  makeRoom(): void;
  close(): void;
}

const FILE = 'log.jsonl';
/** Measured on a full APFS disk: with 16 KB the last words did not fit in 4 of 25 tries, with 256 KB in none. */
const RESERVE = { file: 'reserve', bytes: 256 * 1024 };
const CHUNK = 64 * 1024;
const NEWLINE = 10;

// shortcut: no fsync, so a power failure may cost the last lines; needed once a runner could live through one.
export function openLog(folder: string): Log {
  const fd = fs.openSync(path.join(folder, FILE), fs.constants.O_RDWR | fs.constants.O_CREAT, 0o600);
  fs.writeFileSync(path.join(folder, RESERVE.file), Buffer.alloc(RESERVE.bytes, 1), { mode: 0o600 });
  let size = wholeLines(fd);
  fs.ftruncateSync(fd, size);
  const read = (after: number) => linesOf(fd, after, () => size);
  let last = 0;
  for (const line of read(0)) if ('seq' in line) last = line.seq;

  const write = (line: Line) => {
    const bytes = Buffer.from(`${JSON.stringify(line)}\n`);
    try {
      // Always at the known end: what a failed write left there is overwritten, even if it could not be cut off.
      for (let done = 0; done < bytes.length; ) done += fs.writeSync(fd, bytes, done, bytes.length - done, size + done);
    } catch (error) {
      try { fs.ftruncateSync(fd, size); } catch { /* the next line is written over it */ }
      throw error;
    }
    size += bytes.length;
  };

  return {
    get last() { return last; },
    add(event) {
      write({ seq: last + 1, at: Date.now(), event });
      return (last += 1);
    },
    note: write,
    read,
    makeRoom: () => fs.rmSync(path.join(folder, RESERVE.file), { force: true }),
    close: () => fs.closeSync(fd),
  };
}

/** The lines of a runner that is gone. */
export function* readLog(folder: string, after: number): Generator<Line, void> {
  let fd: number;
  try {
    fd = fs.openSync(path.join(folder, FILE), 'r');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  try {
    const size = wholeLines(fd);
    yield* linesOf(fd, after, () => size);
  } finally {
    fs.closeSync(fd);
  }
}

/** How many bytes there are up to the end of the last whole line. */
function wholeLines(fd: number): number {
  const chunk = Buffer.allocUnsafe(CHUNK);
  for (let end = fs.fstatSync(fd).size; end > 0; ) {
    const from = Math.max(0, end - CHUNK);
    const got = fs.readSync(fd, chunk, 0, end - from, from);
    const cut = chunk.subarray(0, got).lastIndexOf(NEWLINE);
    if (cut >= 0) return from + cut + 1;
    end = from;
  }
  return 0;
}

function linesOf(fd: number, after: number, end: () => number): IterableIterator<Line> {
  const chunk = Buffer.allocUnsafe(CHUNK);
  let ready = chunk.subarray(0, 0);
  let begun: Buffer[] = [];
  let position = 0;
  let past = after === 0;

  const nextText = (): string | null => {
    for (;;) {
      const cut = ready.indexOf(NEWLINE);
      if (cut >= 0) {
        const text = Buffer.concat([...begun, ready.subarray(0, cut)]).toString();
        begun = [];
        ready = ready.subarray(cut + 1);
        return text;
      }
      if (ready.length) begun.push(Buffer.from(ready));
      const got = fs.readSync(fd, chunk, 0, Math.min(CHUNK, end() - position), position);
      ready = chunk.subarray(0, got);
      position += got;
      if (!got) return null;
    }
  };

  return {
    [Symbol.iterator]() { return this; },
    next() {
      for (let text = nextText(); text !== null; text = nextText()) {
        const line = parse(text);
        if (!line) continue;
        if ('seq' in line) {
          past ||= line.seq >= after;
          if (line.seq <= after) continue;
        } else if (!past) continue;
        return { done: false, value: line };
      }
      return { done: true, value: undefined };
    },
  };
}

/** Null for what is no line of ours: a power failure can leave a hole in the middle of a file. */
function parse(text: string): Line | null {
  try {
    const line = JSON.parse(text);
    return line && typeof line === 'object' ? line : null;
  } catch {
    return null;
  }
}

type Growing = Extract<AgentEvent, { type: 'words' | 'thought' | 'writing' }>;

/** Joins growing text to one event per item every `ms`, so that a long answer is not thousands of lines. All else goes through at once. */
export function joinGrowth(pass: (event: AgentEvent) => void, ms = 60) {
  const held = new Map<string, Growing>();
  let timer: NodeJS.Timeout | undefined;

  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    const events = [...held.values()];
    held.clear();
    for (const event of events) pass(event);
  };
  const tell = (event: AgentEvent) => {
    const isText = (event.type === 'words' || event.type === 'thought') && event.add !== undefined && event.full === undefined;
    const isPiece = event.type === 'writing' && event.add !== null;
    if (!(isText || isPiece) || (event.type === 'words' && event.files)) {
      flush();
      pass(event);
      return;
    }
    const key = `${event.type} ${event.itemId}`;
    const before = held.get(key);
    held.set(key, before ? { ...before, add: `${before.add}${event.add}` } : event);
    timer ??= setTimeout(flush, ms);
  };
  return { tell, flush };
}
