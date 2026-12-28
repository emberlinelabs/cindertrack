// How the core and the process of the shells speak: a Unix socket in a folder only the owner can open, and a token that lies beside it.
// Each window has a connection of its own, so a slow one holds up nobody's keys. A newer core may meet an older process: words only gain fields.

import { randomBytes } from 'node:crypto';
import { chmodSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection, createServer, type Server, type Socket } from 'node:net';
import path from 'node:path';
import type { ShellLine } from '../protocol/shells.ts';

/** `note.json`: written once the process listens, gone when it goes. */
export interface Note {
  token: string;
  pid: number;
}

/**
 * The place of a process of ours: `shells`, and beside one of an earlier version, which stays until its last shell is closed, `shells/2` and so on.
 */
export const folderAt = (home: string, place: number) => path.join(home, 'shells', ...(place === 1 ? [] : [String(place)]));
/** All that are there, the first one also when it is not. */
export function foldersIn(home: string): string[] {
  let more: number[] = [];
  try {
    more = readdirSync(folderAt(home, 1), { withFileTypes: true }).filter((one) => one.isDirectory() && /^\d+$/.test(one.name)).map(({ name }) => Number(name));
  } catch {
    // Nobody has opened a shell yet.
  }
  return [1, ...more.sort((a, b) => a - b)].map((place) => folderAt(home, place));
}
export const socketIn = (folder: string) => path.join(folder, 'sock');
export const noteIn = (folder: string) => path.join(folder, 'note.json');

/** A program that runs in the place of a shell, started by itself. It is written down nowhere: its environment may hold keys. */
export interface Run {
  program: string;
  words: string[];
  environment: Record<string, string>;
}

/**
 * What this process can do, said in its first word to the core. The core gives new shells only to one that says at least its own number, and starts
 * another beside one of before, which says less or nothing. Raise it with every new wish or field below, and with a new word of a window (`ShellAskSchema`).
 */
export const generation = 2;

/** What the core asks for. Each is answered under its number, with `value` or `error`. */
export type Wish =
  | { do: 'open'; projectId: string | null; folder: string; byAgent: boolean; name?: string; line?: string; run?: Run; /** Of the project: over the person's own, and written down nowhere. */ environment?: Record<string, string>;
      /** The chat whose agent it is, and the terminal it has had before: the program then runs in that one. A process of before knows of neither. */ chatId?: string; in?: string;
      /** The names of the shells that other processes have of this project: they count, and none is given twice. */ others?: string[] }
  /** Keys for the program of a chat, as they are. */
  | { do: 'press'; id: string; keys: string }
  /** Keeps the keys of its windows back, for a few seconds at most, or only those it has kept so far, or lets them go. */
  | { do: 'hold'; id: string; how: 'back' | 'aside' | 'go' }
  /** Ends the program of a chat; its terminal stays. */
  | { do: 'end'; id: string }
  | { do: 'name'; id: string; name: string }
  /** `force`: also when something runs in it. */
  | { do: 'close'; id: string; force: boolean }
  /** A new shell in the place of one that ended or was lost. */
  | { do: 'again'; id: string; environment?: Record<string, string> }
  /** Types a line into a shell that waits for one, and enters it. Answered with true; a process of before knows nothing of it. */
  | { do: 'type'; id: string; line: string }
  /** The last output, as it was printed. */
  | { do: 'text'; id: string; most: number };
export type Fault = { code: string; text: string };
export type Reply = { n: number; value?: unknown; error?: Fault };
export type Lines = { type: 'shells'; shells: ShellLine[] };

const longestPiece = 16 * 1024 * 1024;

/** Whole messages in both directions: four bytes of length, one that says whether it is JSON or bytes, and the message. */
export class Pipe {
  /** What was said. The other side has shown the token, or it is the process itself. */
  hear: (value: any) => void = () => {};
  take: (bytes: Buffer) => void = () => {};
  gone: () => void = () => {};
  #socket: Socket;
  #open = true;

  constructor(socket: Socket) {
    this.#socket = socket;
    let had: Buffer = Buffer.alloc(0);
    socket.on('data', (chunk: Buffer) => {
      had = had.length > 0 ? Buffer.concat([had, chunk]) : chunk;
      while (this.#open && had.length >= 5) {
        const length = had.readUInt32LE(0);
        if (length > longestPiece) return void socket.destroy();
        if (had.length < 5 + length) return;
        const piece = had.subarray(5, 5 + length);
        const isBytes = had[4] === 1;
        had = had.subarray(5 + length);
        if (isBytes) this.take(piece);
        else this.hear(JSON.parse(piece.toString()));
      }
    });
    // An error is always followed by a close.
    socket.on('error', () => {});
    socket.on('close', () => {
      this.#open = false;
      this.gone();
    });
  }

  tell(value: object): void {
    this.#send(0, Buffer.from(JSON.stringify(value)));
  }
  give(bytes: Uint8Array): void {
    this.#send(1, bytes);
  }
  /** Lets what was said still go out; nothing more is heard. */
  end(): void {
    this.#open = false;
    this.#socket.end();
    // The other side may never read it to its end.
    this.#socket.setTimeout(5_000, () => this.#socket.destroy());
  }

  #send(kind: 0 | 1, bytes: Uint8Array): void {
    if (!this.#socket.writable) return;
    const head = Buffer.alloc(5);
    head.writeUInt32LE(bytes.length, 0);
    head[4] = kind;
    this.#socket.cork();
    this.#socket.write(head);
    this.#socket.write(bytes);
    this.#socket.uncork();
  }
}

export function dial(folder: string, place = socketIn(folder)): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(place);
    socket.once('error', reject);
    socket.once('connect', () => {
      socket.off('error', reject);
      resolve(socket);
    });
  });
}

/** Null: another process has the shells of this folder already. */
export async function listenIn(folder: string, meet: (socket: Socket) => void): Promise<{ server: Server; token: string } | null> {
  const place = socketIn(folder);
  const server = createServer(meet);
  const listen = () =>
    new Promise<boolean>((resolve, reject) => {
      const failed = (error: NodeJS.ErrnoException) => (error.code === 'EADDRINUSE' ? resolve(false) : reject(error));
      server.once('error', failed);
      server.listen(place, () => {
        server.off('error', failed);
        resolve(true);
      });
    });
  const answers = async (at: string) => {
    const other = await dial(folder, at).catch(() => null);
    other?.destroy();
    return other !== null;
  };
  if (!(await listen())) {
    if (await answers(place)) return null;
    // Left by a process that was killed. Taken aside and asked once more: another one that begins just now may have put its own there since.
    // Its name is no longer than the usual one, for the system allows only so much.
    const left = path.join(folder, process.pid.toString(36));
    try {
      renameSync(place, left);
    } catch {
      // The other one was faster, and has taken it away.
    }
    if (await answers(left)) {
      renameSync(left, place);
      return null;
    }
    rmSync(left, { force: true });
    if (!(await listen())) return null;
  }
  chmodSync(place, 0o600);
  const token = randomBytes(32).toString('base64url');
  const fresh = `${noteIn(folder)}.${process.pid}`;
  writeFileSync(fresh, JSON.stringify({ token, pid: process.pid } satisfies Note), { mode: 0o600 });
  renameSync(fresh, noteIn(folder));
  return { server, token };
}
