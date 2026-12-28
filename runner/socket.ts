import { timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

import { namedIn } from '../adapters/printed.ts';
import { ToRunnerSchema, type FromRunner, type StartInput, type ToRunner } from '../protocol/commands.ts';
import { withoutTokens } from '../protocol/identity.ts';
import { callsOver } from './calls.ts';
import type { Life } from './life.ts';
import type { Line, Log } from './log.ts';

/** `start.json`: everything a runner is told when it begins. */
export interface StartFile {
  token: string;
  /** The random name of the pipe on Windows, where a socket is no file. */
  pipe?: string;
  input: StartInput;
  /** The file it was begun from, which names its build. Older builds did not write it down. */
  program?: string;
  /** Keeps the computer awake for a turn while no core is there to do it. */
  awake?: boolean;
  /** Only tests give these. */
  restMs?: number;
  graceMs?: number;
  lookMs?: number;
  holdMs?: number;
}

/** A socket's path may have 103 bytes on macOS and 107 on Linux. */
const LONGEST = 103;

/**
 * Takes the folder's socket, which is the lock: null when it is there already. Nobody ever takes the socket of another away, not even that of
 * a dead runner, because between looking and taking a third could come. A folder has one runner in its life; the next one gets a new folder.
 */
export async function claim(start: StartFile): Promise<net.Server | null> {
  const server = net.createServer();
  // The runner stands in its folder: the short name fits, however long the way to the folder is.
  server.listen(start.pipe ?? 'sock');
  try {
    await once(server, 'listening');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') return null;
    throw error;
  }
  if (!start.pipe) fs.chmodSync('sock', 0o600);
  return server;
}

/** Connects to the runner of a folder. Null: nobody lives there. Any other reason not to get through is thrown. */
export async function reach(folder: string, start: StartFile): Promise<net.Socket | null> {
  let address = start.pipe ?? path.join(folder, 'sock');
  let link: string | undefined;
  if (!start.pipe && Buffer.byteLength(address) > LONGEST) {
    link = fs.mkdtempSync('/tmp/cindertrack-');
    fs.symlinkSync(folder, path.join(link, 'run'));
    address = path.join(link, 'run', 'sock');
  }
  const socket = net.connect(address);
  try {
    await once(socket, 'connect');
    return socket;
  } catch (error) {
    socket.destroy();
    if (['ENOENT', 'ECONNREFUSED', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return null;
    throw error;
  } finally {
    if (link) fs.rmSync(link, { recursive: true, force: true });
  }
}

/** Whole lines, all that came at once together. A letter cut between two pieces comes out whole. */
export function eachLine(socket: net.Socket, take: (lines: string[]) => void): void {
  let begun = '';
  socket.setEncoding('utf8');
  socket.on('data', (piece: string) => {
    begun += piece;
    if (!piece.includes('\n')) return;
    const lines = begun.split('\n');
    begun = lines.pop() ?? '';
    take(lines);
  });
}

/** What the core sends, or the id of a command this runner is too old to understand, or null. */
function read(text: string): ToRunner | { type: 'not-understood'; id: string } | null {
  try {
    const value = JSON.parse(text);
    const frame = ToRunnerSchema.safeParse(value);
    if (frame.success) return frame.data;
    return value?.type === 'do' && typeof value.id === 'string' ? { type: 'not-understood', id: value.id } : null;
  } catch {
    return null;
  }
}

export const isToken = (given: string, token: string) =>
  Buffer.byteLength(given) === Buffer.byteLength(token) && timingSafeEqual(Buffer.from(given), Buffer.from(token));

/**
 * The one line to the core. What goes out is read back from the file, live events too. So there is one order and no seam between old and new,
 * nothing is told that is not written, and a slow core costs no memory.
 */
export function serve(server: net.Server, start: StartFile, log: Log, life: () => Life, onCore: (isThere: boolean) => void = () => {}) {
  let core: { socket: net.Socket; order: number; lines: IterableIterator<Line>; full: boolean } | null = null;
  let count = 0;

  const write = (socket: net.Socket, frame: FromRunner) => socket.write(`${JSON.stringify(frame)}\n`);
  const say = (frame: FromRunner) => { if (core) write(core.socket, frame); };
  const calls = callsOver({ say, isCoreThere: () => core !== null, holdMs: start.holdMs });
  const pump = () => {
    while (core && !core.full) {
      let next: IteratorResult<Line>;
      try {
        next = core.lines.next();
      } catch (error) {
        // The file cannot be read just now. That is no reason to disturb the agent: the core asks again over a new line.
        console.error(error);
        core.socket.destroy();
        return;
      }
      if (next.done) return;
      const line = next.value;
      if ('doing' in line) continue;
      core.full = !write(core.socket, 'seq' in line ? { type: 'event', numbered: line } : { type: 'done', id: line.did, error: line.error });
    }
  };

  const tellPrinted = async ({ id, backgroundId, run }: Extract<ToRunner, { type: 'printed' }>) => {
    const own = await life().printed(backgroundId).catch((error) => {
      console.error(error);
      return null;
    });
    const printed = own?.file || (own?.text.trim() && !own.untold) ? own : (namedIn(run.command, run.folder, run.since) ?? own);
    say({ type: 'printed', id, printed: printed && { ...printed, text: withoutTokens(printed.text, start.input.environment) } });
  };

  const hear = (socket: net.Socket, order: number, text: string) => {
    const frame = read(text);
    // After a stall the lines of one core are read in any order: the one opened last counts, or a core would take over from itself.
    if (frame?.type === 'attach' && isToken(frame.token, start.token) && order >= (core?.order ?? 0)) {
      if (core && core.socket !== socket) {
        const former = core.socket;
        write(former, { type: 'cut', why: 'taken-over' });
        former.end(() => former.destroy());
      }
      core = { socket, order, lines: log.read(frame.after), full: false };
      say({ type: 'here', chatId: start.input.chatId, pid: process.pid, last: log.last, busy: life().busy });
      onCore(true);
      life().attached(frame.after);
      pump();
      calls.here();
    } else if (core?.socket !== socket) socket.destroy();
    else if (frame?.type === 'do') life().take(frame.id, frame.command);
    else if (frame?.type === 'confirm') life().confirm(frame.seq);
    else if (frame?.type === 'ping') say({ type: 'pong', id: frame.id });
    else if (frame?.type === 'printed') void tellPrinted(frame);
    else if (frame?.type === 'called') calls.answered(frame.id, frame.answer);
    else if (frame?.type === 'close') void life().leave('closed');
    else if (frame?.type === 'not-understood') say({ type: 'done', id: frame.id, error: { code: 'not-understood', text: 'This runner is older than the command' } });
  };

  server.on('connection', (socket) => {
    socket.on('error', () => { /* 'close' follows */ });
    socket.on('drain', () => { if (core?.socket === socket) { core.full = false; pump(); } });
    socket.on('close', () => { if (core?.socket === socket) { core = null; onCore(false); life().away(); calls.away(); } });
    const order = (count += 1);
    eachLine(socket, (lines) => { for (const line of lines) hear(socket, order, line); });
  });
  return { say, pump, call: calls.call };
}
