import { createReadStream } from 'node:fs';
import { open, readdir, stat } from 'node:fs/promises';
import { createZstdDecompress } from 'node:zlib';

import type { AgentEvent } from '../protocol/events.ts';
import type { Adapter, OutsideChat, OutsideEvent } from './contract.ts';

/**
 * Reads the files in which agents keep their own chats: one JSON object a line, only ever added to, up to hundreds of megabytes. Nothing
 * here knows an agent, and nothing here writes.
 */

export type Fields = Record<string, any>;
export interface Line {
  /** Where it begins, in bytes. */
  place: number;
  value: Fields;
  /** It is no JSON, as after a crash in the middle of writing, or longer than can be read. Only told to who asks for it. */
  isBroken?: true;
}

/** Not there is nothing to read. There and not readable is a failure, and nobody may take it for "empty". */
export const namesIn = (folder: string): Promise<string[]> => unlessGone(readdir(folder)).then((names) => names ?? []);

export async function unlessGone<T>(work: Promise<T>): Promise<T | null> {
  return work.catch((error) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  });
}

/** The file was made, written to or moved here since then. One from another computer was changed long ago and is new all the same. */
export async function changedSince(file: string, since: number): Promise<boolean> {
  const known = await unlessGone(stat(file));
  return known !== null && known.isFile() && Math.max(known.mtimeMs, known.birthtimeMs, known.ctimeMs) >= since;
}

const LF = 10;
const piece = 1024 * 1024;
/** A longer line is left out: no text of JavaScript could hold much more. */
const longestLine = 256 * 1024 * 1024;

export interface Bytes {
  size: number;
  changedAt: number;
  /** All there is; false when only the beginning of a packed file was unpacked. */
  isWhole: boolean;
  read(from: number, to: number): Promise<Buffer>;
  close(): Promise<void>;
}

/** shortcut: a packed file is held in memory as a whole, until one of over 256 MB turns up. `most`: no more than its beginning is wanted. */
export async function openBytes(file: string, most = Infinity): Promise<Bytes> {
  const { size, mtimeMs: changedAt } = await stat(file);
  if (!/\.zstd?$/.test(file)) {
    const handle = await open(file, 'r');
    return {
      size, changedAt, isWhole: true,
      async read(from, to) {
        const into = Buffer.alloc(Math.max(0, to - from));
        const { bytesRead } = await handle.read(into, 0, into.length, from);
        return into.subarray(0, bytesRead);
      },
      close: () => handle.close(),
    };
  }
  const parts: Buffer[] = [];
  let length = 0;
  const packed = createReadStream(file);
  const unpacked = packed.pipe(createZstdDecompress());
  packed.on('error', (error) => unpacked.destroy(error));
  let isWhole = true;
  // A `.zstd` grows pack by pack: like half a line, half a pack stands at its end while it is written, or after a crash.
  const pieces = async function* () {
    try {
      yield* unpacked;
    } catch (error) {
      if (!file.endsWith('.zstd') || (error as NodeJS.ErrnoException).code !== 'Z_BUF_ERROR') throw error;
    }
  };
  for await (const part of pieces()) {
    parts.push(part);
    length += part.length;
    if (length > longestLine) throw new Error(`${file} is too large to be unpacked`);
    if (length < most) continue;
    isWhole = false;
    break;
  }
  packed.destroy();
  const all = Buffer.concat(parts);
  return { size: all.length, changedAt, isWhole, read: async (from, to) => all.subarray(from, to), close: async () => {} };
}

function parse(raw: Buffer): Fields | null {
  if (raw.length < 2) return null;
  try {
    const value = JSON.parse(raw.toString('utf8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null;
  } catch {
    // Half a line stands at the end while it is being written.
    return null;
  }
}

/** The lines from the beginning on, within the first `most` bytes. */
export async function* linesAhead(bytes: Bytes, most: number): AsyncGenerator<Line> {
  const end = Math.min(bytes.size, most);
  let rest = Buffer.alloc(0);
  let place = 0;
  for (let at = 0, step = 64 * 1024; at < end; step *= 2) {
    const read = await bytes.read(at, Math.min(end, at + step));
    if (read.length === 0) break;
    at += read.length;
    rest = Buffer.concat([rest, read]);
    let start = 0;
    for (let cut = rest.indexOf(LF); cut >= 0; cut = rest.indexOf(LF, start)) {
      const value = parse(rest.subarray(start, cut));
      if (value) yield { place: place + start, value };
      start = cut + 1;
    }
    rest = rest.subarray(start);
    place += start;
  }
  const value = end === bytes.size ? parse(rest) : null;
  if (value) yield { place, value };
}

/** The lines that begin before `before` and not before `least`, the last one first. `only` looks at the bytes of a line before it is read. */
export async function* linesBack(bytes: Bytes, before: number, { least = 0, only = (_raw: Buffer): boolean => true, tellsBroken = false } = {}): AsyncGenerator<Line> {
  /** The end of a line whose beginning is not there yet. */
  let tail: Buffer[] = [];
  let length = 0;
  for (let to = before; to > least; ) {
    const from = Math.max(least, to - piece);
    const read = await bytes.read(from, to);
    let end = read.length;
    while (end > 0) {
      const cut = read.lastIndexOf(LF, end - 1);
      if (cut < 0) break;
      const isTooLong = length > longestLine;
      const raw = isTooLong ? Buffer.alloc(0) : Buffer.concat([read.subarray(cut + 1, end), ...tail]);
      // Behind the last break stands what is just being written.
      const isAtEnd = from + end === bytes.size;
      tail = [];
      length = 0;
      end = cut;
      const value = raw.length > 0 && only(raw) ? parse(raw) : null;
      if (value) yield { place: from + cut + 1, value };
      else if (tellsBroken && !isAtEnd && (isTooLong || raw.length > 1)) yield { place: from + cut + 1, value: {}, isBroken: true };
    }
    length += end;
    if (length > longestLine) tail = [];
    else tail.unshift(read.subarray(0, end));
    to = from;
  }
  const raw = Buffer.concat(tail);
  // Where reading stops short of the beginning, the first line is most likely a half one.
  const value = least === 0 && length <= longestLine && only(raw) ? parse(raw) : null;
  if (value) yield { place: 0, value };
}

async function lineAt(bytes: Bytes, place: number): Promise<Line | null> {
  for (let step = 64 * 1024; place < bytes.size; step *= 8) {
    const read = await bytes.read(place, Math.min(bytes.size, place + step));
    const cut = read.indexOf(LF);
    if (cut < 0 && place + step < bytes.size) continue;
    const value = parse(cut < 0 ? read : read.subarray(0, cut));
    return value && { place, value };
  }
  return null;
}

/** Goes back through a file and finds the lines of the chat as it is now, without what was taken back or went on in another branch. */
export interface Walk {
  /** What was found so far, in any order. */
  lines: Line[];
  /** What the person wrote and the agent does not go on with: behind the same line the chat went on in another way. Some of it may be in `lines` too. */
  apart?: Line[];
  /** True: this line belongs to the chat. */
  take(line: Line): boolean;
  /** Nothing found so far leans on a line further back, as the result of a tool does on its call. */
  isWhole(): boolean;
  /** Nothing older belongs to it. */
  isOver?(): boolean;
  /** There is no older line: what waited for one is decided now. */
  atBeginning?(): void;
}

/** Turns the lines of a chat, oldest first, into what a living chat would have told. */
export interface Telling {
  take(line: Line): AgentEvent[];
  /** `goesOn`: the turn does, in the next part. `lives`: it may still be at work. */
  end(how: 'goesOn' | 'lives' | 'over'): AgentEvent[];
  /** What stands in other files about this line, such as the work of a helper that began with it. Told right behind it. */
  beside?(line: Line): Promise<{ at: number; event: AgentEvent }[]>;
}

export interface Format {
  open(chat: OutsideChat): Promise<Bytes>;
  /** `after`: the first line of the part that follows; null at the end of the file. */
  walk(after: Line | null): Walk;
  /** Whether a turn begins with this line. `older` is the line of the chat before it. */
  begins(line: Line, older: Line | null): boolean;
  timeOf(line: Line): number;
  /** The words of a line that is in `Walk.apart`. */
  wordsOf?(line: Line): string;
  /** Puts the lines of a part into the order in which they are told, where that is not the one of the file. They come in that of the file. */
  inOrder?(lines: Line[]): Line[];
  tell(chat: OutsideChat): Telling;
}

const brokenLine = 'Something that was said here cannot be read any more: the file of the agent is damaged at this place.';

/** A part ends with the turn that makes it this long, and in the middle of a turn only when there is no end to it. */
const enoughLines = 60;
const mostBytes = 8 * 1024 * 1024;

async function partBefore(format: Format, bytes: Bytes, before: number, after: Line | null): Promise<{ lines: Line[]; from: number; apart: Line[] }> {
  const lines: Line[] = [];
  const apart: Line[] = [];
  const inOrder = (all: Line[]) => {
    const inFile = all.sort((a, b) => a.place - b.place);
    return format.inOrder?.(inFile) ?? inFile;
  };
  let broken: Line[] = [];
  let walk = format.walk(after);
  for (let start = before; ; ) {
    let first: Line | null = null;
    if (walk.isOver?.()) break;
    for await (const line of linesBack(bytes, start, { tellsBroken: true })) {
      if (line.isBroken) {
        broken.push(line);
        continue;
      }
      const mayBegin = first !== null && walk.isWhole();
      const found = walk.lines.length;
      if (!walk.take(line)) continue;
      // Only now is it known what stood before `first`.
      if (mayBegin && first && (before - first.place > mostBytes || (lines.length + found >= enoughLines && format.begins(first, line)))) {
        const { place } = first;
        lines.push(...[...walk.lines, ...broken].filter((one) => one.place >= place));
        return { lines: inOrder(lines), from: place, apart: [...apart, ...(walk.apart ?? [])].filter((one) => one.place >= place) };
      }
      first = line;
      if (walk.isOver?.()) break;
    }
    walk.atBeginning?.();
    lines.push(...walk.lines);
    apart.push(...(walk.apart ?? []));
    if (!walk.isOver || walk.isOver()) break;
    // The line it leans on is not in the file. What stands before belongs to the chat all the same.
    if (first) start = first.place;
    else if (!after) break;
    after = null;
    walk = format.walk(null);
    broken = broken.filter((one) => one.place >= start);
  }
  return { lines: inOrder([...lines, ...broken]), from: 0, apart };
}

const minutes = 5;
/** The file grew a moment ago: somebody may be at work with it. */
export const isRecent = (changedAt: number) => Date.now() - changedAt < minutes * 60_000;

export async function grownLately(chats: Pick<OutsideChat, 'agentSession' | 'file'>[]): Promise<Map<string, 'open' | 'maybe'>> {
  const found = new Map<string, 'open' | 'maybe'>();
  await Promise.all(chats.map(async ({ agentSession, file }) => {
    const known = await stat(file).catch(() => null);
    if (known && isRecent(known.mtimeMs)) found.set(agentSession, 'maybe');
  }));
  return found;
}

export function readingOf(format: Format): Required<Pick<Adapter, 'readOutside' | 'outsidePage'>> {
  function telling(chat: OutsideChat) {
    const told = format.tell(chat);
    let [at, place] = [chat.createdAt, 0];
    let older: Line | null = null;
    const placed = (events: AgentEvent[]): OutsideEvent[] => events.map((event) => ({ at, place, event }));
    return {
      async take(line: Line): Promise<OutsideEvent[]> {
        if (line.isBroken) return [{ at, place: line.place, event: { type: 'said', itemId: `broken/${line.place}`, level: 'warning', text: brokenLine } }];
        const events = told.take(line);
        // A turn that is over because the next one begins ended with the line before, which may be days ago.
        const ends = format.begins(line, older) ? events.findLastIndex(({ type }) => type === 'turn-over') + 1 : 0;
        const before = placed(events.slice(0, ends));
        [at, place, older] = [format.timeOf(line) || at, line.place, line];
        const beside = ((await told.beside?.(line)) ?? []).map((one) => ({ ...one, place }));
        return [...before, ...placed(events.slice(ends)), ...beside];
      },
      end: (how: Parameters<Telling['end']>[0]) => placed(told.end(how)),
    };
  }

  return {
    async *readOutside(chat) {
      const bytes = await format.open(chat);
      try {
        // Back to the beginning first, to learn where the parts begin; then forward, so that no more than one is held at a time.
        const parts: { before: number; after: Line | null }[] = [];
        for (let before = bytes.size; before > 0; ) {
          const after = await lineAt(bytes, before);
          parts.push({ before, after });
          before = (await partBefore(format, bytes, before, after)).from;
        }
        const told = telling(chat);
        for (const { before, after } of parts.reverse()) {
          for (const line of (await partBefore(format, bytes, before, after)).lines) yield* await told.take(line);
        }
        yield* told.end('over');
      } finally {
        await bytes.close();
      }
    },
    async outsidePage(chat, wanted) {
      const bytes = await format.open(chat);
      try {
        const before = Math.min(wanted ?? bytes.size, bytes.size);
        const after = await lineAt(bytes, before);
        const { lines, from, apart } = await partBefore(format, bytes, before, after);
        const told = telling(chat);
        const events: OutsideEvent[] = [];
        for (const line of lines) events.push(...(await told.take(line)));
        const goesOn = after !== null && !format.begins(after, lines.at(-1) ?? null);
        events.push(...told.end(goesOn ? 'goesOn' : !after && isRecent(bytes.changedAt) ? 'lives' : 'over'));
        const { wordsOf } = format;
        return { events, from, ...(wordsOf && apart.length > 0 && { apart: apart.map((line) => ({ at: format.timeOf(line), place: line.place, text: wordsOf(line) })) }) };
      } finally {
        await bytes.close();
      }
    },
  };
}
