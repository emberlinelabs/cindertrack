// One shell: its program, what it printed, the windows it is seen in, and its files on disk.

import { appendFileSync, existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ShellAsk, ShellLine, ShellPlace, ShellTell } from '../protocol/shells.ts';
import { startPty, type Pty } from './pty.ts';
import { Past } from './screen.ts';
import type { Pipe, Run } from './socket.ts';

const mostKept = 2 * 1024 * 1024;
/** A program is held back when a window has this much left to draw, and goes on when all have less than the second. */
const muchUnread = 512 * 1024;
const littleUnread = 128 * 1024;
/** A phone that sleeps draws nothing and says nothing: it must not hold a program for long. It catches up when it comes back. */
const stalledAfter = 10_000;
/** Replayed in pieces, so that a slow line shows that it moves. */
const pieceOf = 64 * 1024;
/** A shell that still reads its start files swallows keys: they wait for its first output, but not for ever. */
const firstOutputWithin = 5_000;
const writeEvery = 1_000;
const drawAnewWithin = 100;
/** A program can begin or end without a word, and then nothing else says so. */
const lookEvery = 1_000;
/** Whoever holds the keys back may be gone by then. */
const keysHeldFor = 10_000;

const mended = '\x1b[!p\x1b[?1000l\x1b[?1004l\x1b[?1006l\x1b[?25h\x1b[0m\x1b[0 q';

type Kept = Pick<ShellLine, 'id' | 'projectId' | 'name' | 'folder' | 'byAgent' | 'isAgent' | 'chatId' | 'state' | 'exitCode' | 'title' | 'cols' | 'rows' | 'createdAt'>;

interface Window {
  pipe: Pipe;
  size: { cols: number; rows: number } | null;
  read: number;
  /** `read` when the program was held back or last looked after. */
  readBefore: number;
  /** It began with an empty screen and has not said its size yet. */
  isNew: boolean;
}

const recordOf = (folder: string, id: string) => path.join(folder, `${id}.shell`);

/** What an earlier process has left; its programs ended with it. */
export function readShell(folder: string, id: string, changed: () => void): Shell {
  const kept = JSON.parse(readFileSync(recordOf(folder, id), 'utf8')) as Kept;
  return new Shell(folder, kept.state === 'running' ? { ...kept, state: 'lost' } : kept, changed);
}

export class Shell {
  readonly line: Kept;
  #past = new Past(mostKept);
  #pty: Pty | null = null;
  #program: string | null = null;
  #windows = new Set<Window>();
  #lead: Window | null = null;
  /** A hand was on it. Otherwise it leads only because it came first. */
  #leadIsUsed = false;
  #isHeld = false;
  #stalled: NodeJS.Timeout | undefined;
  /** Keys that wait for the shell to be there. */
  #early: Buffer[] | null = null;
  #ready: NodeJS.Timeout | undefined;
  /** Keys of the windows from the time in which the core pressed some itself. */
  #kept: Buffer[] = [];
  #isKeeping = false;
  #keeping: NodeJS.Timeout | undefined;
  #looking: NodeJS.Timeout | undefined;
  #watching: NodeJS.Timeout | undefined;
  /** Up to where a window has shown it. */
  #seen = 0;
  #onEnd = new Set<() => void>();
  #changed: () => void;
  #folder: string;
  #writing: NodeJS.Timeout | undefined;
  #written = 0;
  #fileSize = 0;

  constructor(folder: string, line: Kept, changed: () => void) {
    this.#folder = folder;
    this.line = line;
    this.#changed = changed;
    if (existsSync(this.#pastFile)) {
      const bytes = readFileSync(this.#pastFile);
      for (let at = 0; at < bytes.length; at += pieceOf) this.#past.add(bytes.subarray(at, at + pieceOf));
      this.#seen = this.#written = this.#past.end;
      this.#fileSize = bytes.length;
    }
    this.#keep();
  }

  get shown(): ShellLine {
    return { ...this.line, pid: this.#pty?.pid, program: this.#program, unseen: this.#past.end > this.#seen };
  }

  /** Throws when there can be no shell. `line` is typed and entered once it is ready; `run` takes the place of the shell. */
  start(line?: string, { run, environment }: { run?: Run; environment?: Record<string, string> } = {}): void {
    // Of a shell that was here before.
    if (this.#past.end > 0) this.#print(Buffer.from(`${this.#past.follower.secondScreen ? '\x1b[?1049l' : ''}${mended}\x1b[?2004l\x1b[?1l\x1b>\x1b]2;\x07\r\n`));
    this.#pty = startPty({
      ...this.line,
      run,
      environment,
      printed: (bytes) => {
        this.#print(bytes);
        this.#look();
        this.#isReady();
      },
      over: (exitCode) => this.#over(exitCode),
    });
    this.#early = line === undefined ? [] : [Buffer.from(`${line}\r`)];
    this.#ready = setTimeout(() => this.#isReady(), firstOutputWithin);
    this.#watching = setInterval(() => this.#compare(), lookEvery);
    this.line.title = '';
    this.#setState('running', null);
  }

  /** Looks now, because a question about it is asked now. */
  program(): string | null {
    return (this.#program = this.#pty?.program() ?? null);
  }

  name(name: string): void {
    this.line.name = name;
    this.#keep();
    this.#changed();
  }

  /** What somebody has begun to write there goes first: together with that it would be another command. */
  enter(line: string): void {
    this.#type(Buffer.from(`\x15${line}\r`));
  }

  /** Keys of the core, for the program of a chat. */
  press(keys: string): void {
    this.#type(Buffer.from(keys));
  }

  holdKeys(how: 'back' | 'aside' | 'go'): void {
    clearTimeout(this.#keeping);
    this.#isKeeping = how === 'back';
    if (this.#isKeeping) this.#keeping = setTimeout(() => this.holdKeys('go'), keysHeldFor);
    if (how === 'go') for (const bytes of this.#kept.splice(0)) this.#type(bytes);
  }

  /** Ends what runs; the shell stays, with all it has printed. */
  async end(): Promise<void> {
    if (!this.#pty) return;
    const ended = new Promise<void>((resolve) => this.#onEnd.add(resolve));
    this.#pty.end();
    await ended;
  }

  /** Whoever reads it goes by the list for what runs, so that is looked at first. */
  text(most: number): string {
    this.#compare();
    return this.#past.since(Math.max(this.#past.start, this.#past.end - most)).toString();
  }

  /** Ends what runs and forgets everything. */
  async close(): Promise<void> {
    await this.end();
    clearTimeout(this.#writing);
    for (const { pipe } of this.#windows) {
      pipe.tell({ type: 'bye', error: { code: 'closed', text: 'This shell was closed.' } } satisfies ShellTell);
      pipe.end();
    }
    for (const file of [this.#pastFile, recordOf(this.#folder, this.line.id)]) rmSync(file, { force: true });
  }

  /** A window opens. From now on the pipe is this shell's. */
  join(pipe: Pipe, after: ShellPlace | null, led: boolean): void {
    const past = this.#past;
    const goesOn = after?.run === past.run && after.at >= past.start && after.at <= past.end;
    const at = goesOn ? after.at : past.start;
    const window: Window = { pipe, size: null, read: at, readBefore: at, isNew: !goesOn };
    this.#windows.add(window);
    const before = this.#lead;
    if (!before || (led && !this.#leadIsUsed)) this.#lead = window;
    if (before && this.#lead !== before) this.#tellSize(before);
    if (this.#lead === window) this.#leadIsUsed = led;
    pipe.hear = (ask: ShellAsk) => this.#hear(window, ask);
    pipe.take = (bytes) => {
      // A window that loses the focus says so to the program; that is no use of it.
      if (bytes.toString('latin1') !== '\x1b[O') this.#use(window);
      if (this.#isKeeping) this.#kept.push(Buffer.from(bytes));
      else this.#type(Buffer.from(bytes));
    };
    pipe.gone = () => this.#leave(window);

    const { state, exitCode, title } = this.line;
    const modes = goesOn ? '' : past.modesAtStart;
    this.#tell(window, { type: 'joined', run: past.run, at, now: past.end, reset: !goesOn, modes });
    this.#tellSize(window);
    this.#tell(window, { type: 'title', title });
    this.#tell(window, { type: 'state', state, exitCode });
    const missed = past.since(at);
    for (let from = 0; from < missed.length; from += pieceOf) pipe.give(missed.subarray(from, from + pieceOf));
    this.#seen = past.end;
    this.#changed();
    this.#balance();
  }

  /** Everything on disk, before this process goes. */
  flush(): void {
    clearTimeout(this.#writing);
    this.#write();
  }

  #hear(window: Window, ask: ShellAsk): void {
    switch (ask.type) {
      case 'size':
        window.size = { cols: ask.cols, rows: ask.rows };
        if (this.#lead === window) this.#resize(window.size);
        // Its picture was put together from old pieces, perhaps of another size.
        if (window.isNew && this.#past.follower.secondScreen) this.#drawAnew();
        window.isNew = false;
        return;
      case 'use':
        return this.#use(window);
      case 'read':
        window.read = Math.min(Math.max(ask.at, window.read), this.#past.end);
        return this.#balance();
      case 'mend':
        return this.#print(Buffer.from(`${this.#past.follower.secondScreen ? '\x1b[?1049l' : ''}${mended}`));
      case 'clear':
        this.#print(Buffer.from('\x1b[3J'));
        // The shell itself clears the rest and shows its line again.
        if (this.program() === null) this.#type(Buffer.from('\x0c'));
        return;
    }
  }

  #use(window: Window): void {
    if (this.#lead === window) this.#leadIsUsed = true;
    if (this.#lead === window) return;
    this.#lead = window;
    this.#leadIsUsed = true;
    const { size } = window;
    if (size && (size.cols !== this.line.cols || size.rows !== this.line.rows)) this.#resize(size);
    else for (const one of this.#windows) this.#tellSize(one);
  }

  #resize({ cols, rows }: { cols: number; rows: number }): void {
    if (cols === this.line.cols && rows === this.line.rows) return;
    Object.assign(this.line, { cols, rows });
    // First the windows, then the program: what it draws for the new size has to find it.
    for (const window of this.#windows) this.#tellSize(window);
    this.#pty?.resize(cols, rows);
    this.#keep();
  }

  /** Programs draw everything when the size changes, and only then: so it does for a moment. */
  #drawAnew(): void {
    const { cols, rows } = this.line;
    this.#pty?.resize(cols, rows - 1);
    setTimeout(() => this.#pty?.resize(this.line.cols, this.line.rows), drawAnewWithin);
  }

  #leave(window: Window): void {
    this.#windows.delete(window);
    // Nobody leads until a window is used or opened: a phone in a pocket would break the lines of a desk that loads its page again.
    if (this.#lead === window) this.#lead = null;
    this.#balance();
  }

  #type(bytes: Buffer): void {
    if (this.#early) this.#early.push(bytes);
    else this.#pty?.write(bytes);
    this.#look();
  }

  #isReady(): void {
    if (!this.#early) return;
    clearTimeout(this.#ready);
    const early = this.#early;
    this.#early = null;
    for (const bytes of early) this.#pty?.write(bytes);
  }

  #print(bytes: Buffer): void {
    const past = this.#past;
    const wasSeen = this.#seen === past.end;
    past.add(bytes);
    for (const { pipe } of this.#windows) pipe.give(bytes);
    if (this.#windows.size > 0) this.#seen = past.end;
    else if (wasSeen) this.#changed();
    const { title } = past.follower;
    if (title !== this.line.title) {
      this.line.title = title;
      for (const window of this.#windows) this.#tell(window, { type: 'title', title });
      this.#keep();
      this.#changed();
    }
    this.#balance();
    this.#writing ??= setTimeout(() => this.#write(), writeEvery);
  }

  #over(exitCode: number): void {
    this.#pty = null;
    this.#early = null;
    this.#program = null;
    clearTimeout(this.#ready);
    clearTimeout(this.#keeping);
    [this.#isKeeping, this.#kept] = [false, []];
    clearTimeout(this.#looking);
    this.#looking = undefined;
    clearInterval(this.#watching);
    this.#isHeld = false;
    clearTimeout(this.#stalled);
    this.#setState('ended', exitCode);
    for (const tell of this.#onEnd) tell();
    this.#onEnd.clear();
  }

  #setState(state: ShellLine['state'], exitCode: number | null): void {
    Object.assign(this.line, { state, exitCode });
    for (const window of this.#windows) this.#tell(window, { type: 'state', state, exitCode });
    this.#keep();
    this.#changed();
  }

  /** What runs may be another program a moment after something was typed or printed. */
  #look(): void {
    this.#looking ??= setTimeout(() => {
      this.#looking = undefined;
      this.#compare();
    }, 200);
  }

  #compare(): void {
    const before = this.#program;
    if (this.program() !== before) this.#changed();
  }

  /** Holds the program back while a window has too much left to draw. */
  #balance(): void {
    if (!this.#pty) return;
    const unread = Math.max(0, ...[...this.#windows].map((window) => this.#past.end - window.read));
    if (!this.#isHeld && unread > muchUnread) {
      this.#isHeld = true;
      this.#pty.hold();
      this.#watchStalled();
    } else if (this.#isHeld && unread < littleUnread) {
      this.#isHeld = false;
      clearTimeout(this.#stalled);
      this.#pty.letGo();
    }
  }

  #watchStalled(): void {
    for (const window of this.#windows) window.readBefore = window.read;
    this.#stalled = setTimeout(() => {
      for (const window of this.#windows) {
        if (window.read > window.readBefore || this.#past.end - window.read < littleUnread) continue;
        this.#tell(window, { type: 'bye', error: { code: 'too-slow', text: 'This window fell too far behind. It has to connect again.' } });
        window.pipe.end();
        this.#leave(window);
      }
      if (this.#isHeld) this.#watchStalled();
    }, stalledAfter);
  }

  #tell({ pipe }: Window, tell: ShellTell): void {
    pipe.tell(tell);
  }
  #tellSize(window: Window): void {
    this.#tell(window, { type: 'size', cols: this.line.cols, rows: this.line.rows, leads: this.#lead === window });
  }

  get #pastFile(): string {
    return path.join(this.#folder, `${this.line.id}.past`);
  }

  #keep(): void {
    const file = recordOf(this.#folder, this.line.id);
    this.#onDisk(() => {
      writeFileSync(`${file}.new`, JSON.stringify(this.line), { mode: 0o600 });
      renameSync(`${file}.new`, file);
    });
  }

  /** Read only after this process was killed or the computer went down, so what was printed in the last second may be missing. */
  #write(): void {
    this.#writing = undefined;
    const past = this.#past;
    this.#onDisk(() => {
      const isGap = this.#written < past.start;
      if (isGap || this.#fileSize + past.end - this.#written > 2 * mostKept) {
        writeFileSync(`${this.#pastFile}.new`, Buffer.concat([Buffer.from(past.modesAtStart), past.since(past.start)]), { mode: 0o600 });
        renameSync(`${this.#pastFile}.new`, this.#pastFile);
        this.#fileSize = statSync(this.#pastFile).size;
      } else {
        const fresh = past.since(this.#written);
        appendFileSync(this.#pastFile, fresh, { mode: 0o600 });
        this.#fileSize += fresh.length;
      }
      this.#written = past.end;
    });
  }

  /** A full disk ends no shell. */
  #onDisk(work: () => void): void {
    try {
      work();
    } catch (error) {
      console.error(`Shell ${this.line.id} could not be written down:`, error);
    }
  }
}
