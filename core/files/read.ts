import { createHash } from 'node:crypto';
import { access, constants, type FileHandle } from 'node:fs/promises';
import type { IncomingHttpHeaders, OutgoingHttpHeaders } from 'node:http';
import path from 'node:path';
import { Transform } from 'node:stream';
import type { Media, Opened, Spot } from '../../protocol/files.ts';
import type { Answered } from '../http.ts';
import { decode, encodingOf, guess, markOf } from './encoding.ts';
import type { Place, Places } from './places.ts';

export const largestWhole = 5 * 1024 * 1024;
const largestPart = 512 * 1024;

const types: Record<string, [Media, string]> = {
  '.png': ['picture', 'image/png'],
  '.jpg': ['picture', 'image/jpeg'],
  '.jpeg': ['picture', 'image/jpeg'],
  '.gif': ['picture', 'image/gif'],
  '.webp': ['picture', 'image/webp'],
  '.avif': ['picture', 'image/avif'],
  '.bmp': ['picture', 'image/bmp'],
  '.ico': ['picture', 'image/x-icon'],
  '.svg': ['picture', 'image/svg+xml'],
  '.mp3': ['sound', 'audio/mpeg'],
  '.m4a': ['sound', 'audio/mp4'],
  '.aac': ['sound', 'audio/aac'],
  '.wav': ['sound', 'audio/wav'],
  '.ogg': ['sound', 'audio/ogg'],
  '.opus': ['sound', 'audio/ogg'],
  '.flac': ['sound', 'audio/flac'],
  '.mp4': ['film', 'video/mp4'],
  '.m4v': ['film', 'video/mp4'],
  '.mov': ['film', 'video/quicktime'],
  '.webm': ['film', 'video/webm'],
  '.pdf': ['pdf', 'application/pdf'],
};

/** What a file is by its name. Null: a text, or something no browser shows. */
export const typeOf = (name: string): [Media, string] | null => types[path.extname(name).toLowerCase()] ?? null;

/** The type of a picture a browser can show; null: this is none. */
export function pictureType(name: string): string | null {
  const [media, type] = typeOf(name) ?? [];
  return media === 'picture' ? type! : null;
}

async function mediaOf(handle: FileHandle, name: string): Promise<[Media, string] | null> {
  const known = typeOf(name);
  // A page that calls itself a PDF would run in the app.
  if (known?.[0] === 'pdf' && !(await readAt(handle, 0, 5)).equals(Buffer.from('%PDF-'))) return null;
  return known;
}

/** `from`: the line a large text shall begin with, or where the part before it ended. */
export async function openFile(places: Places, place: Place, from: { line: number; at?: number } = { line: 1, at: 0 }): Promise<Opened> {
  // Its size and time are taken before its text: whatever is written in between makes the next save ask, and is never written over.
  const { handle, stats } = await places.open(place);
  try {
    const { size, mtimeMs } = stats;
    const about = { path: place.path, outside: place.outside, size, changedAt: mtimeMs };
    const media = await mediaOf(handle, place.path);
    if (media && media[1] !== 'image/svg+xml') return { ...about, kind: media[0], type: media[1], source: null };

    if (size > largestWhole) return media ? { ...about, kind: media[0], type: media[1], source: null } : { ...about, ...(await partOf(handle, size, from)) };

    const bytes = await readAt(handle, 0, size);
    const read = decode(bytes);
    if (!read) return { ...about, kind: 'other' };
    const mayWrite = !place.outside && read.encoding !== 'unknown' && (await access(place.real, constants.W_OK).then(() => true, () => false));
    const whole = { ...read, mayWrite, version: { time: mtimeMs, size, hash: hashOf(bytes) } };
    return media ? { ...about, kind: media[0], type: media[1], source: whole } : { ...about, kind: 'text', ...whole, part: null };
  } finally {
    await handle.close();
  }
}

export const hashOf = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** So many bytes, fewer when the file has shrunk. One that grows is read as long as it was. */
export async function readAt(handle: FileHandle, at: number, length: number): Promise<Buffer> {
  const bytes = Buffer.allocUnsafe(length);
  let open = bytes;
  for (let got = 1; got > 0 && open.length > 0; open = open.subarray(got)) {
    ({ bytesRead: got } = await handle.read(open, 0, open.length, at + length - open.length));
  }
  return bytes.subarray(0, length - open.length);
}

async function partOf(handle: FileHandle, size: number, from: { line: number; at?: number }): Promise<Omit<Extract<Opened, { kind: 'text' }>, 'path' | 'outside' | 'size' | 'changedAt'> | { kind: 'other' }> {
  const head = await readAt(handle, 0, largestPart);
  const marked = encodingOf(head);
  // shortcut: UTF-16 over 5 MB is not shown, its lines would have to be found in pairs of bytes; to be added when somebody has one.
  if (marked !== 'utf-8' && marked !== 'utf-8-bom') return { kind: 'other' };
  const { line, at } = from.at === undefined ? await findLine(handle, size, from.line) : { line: from.line, at: Math.min(from.at, size) };

  let bytes = await readAt(handle, at, Math.min(largestPart, size - at));
  if (at + bytes.length < size) {
    const end = bytes.lastIndexOf(10) + 1;
    bytes = bytes.subarray(0, end || endOfLetter(bytes));
  }
  const after = at + bytes.length;
  const encoding = isUtf8(head) ? marked : 'unknown';
  const body = at === 0 ? bytes.subarray(markOf(encoding).length) : bytes;
  return {
    kind: 'text',
    text: encoding === 'unknown' ? guess(body) : body.toString(),
    encoding,
    mayWrite: false,
    version: null,
    part: { line, next: bytes.length > 0 && after < size ? { line: line + countLines(bytes), at: after } : null },
  };
}

function isUtf8(head: Buffer): boolean {
  try {
    // The last letter may be cut.
    new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: true });
    return true;
  } catch {
    return false;
  }
}

/** Where the last whole letter ends. */
function endOfLetter(bytes: Buffer): number {
  let begin = bytes.length - 1;
  while (begin > bytes.length - 4 && (bytes[begin]! & 0xc0) === 0x80) begin--;
  const first = bytes[begin]!;
  const length = first >= 0xf0 ? 4 : first >= 0xe0 ? 3 : first >= 0xc0 ? 2 : 1;
  return begin + length > bytes.length ? begin : bytes.length;
}

function countLines(bytes: Buffer): number {
  let count = 0;
  for (let at = bytes.indexOf(10); at >= 0; at = bytes.indexOf(10, at + 1)) count++;
  return count;
}

/** Where a line begins; the last one when there are fewer. Reads the file up to there. */
async function findLine(handle: FileHandle, size: number, wanted: number): Promise<Spot> {
  let spot: Spot = { line: 1, at: 0 };
  for (let from = 0; from < size && spot.line < wanted; ) {
    const bytes = await readAt(handle, from, Math.min(1024 * 1024, size - from));
    if (bytes.length === 0) break;
    for (let at = bytes.indexOf(10); at >= 0 && spot.line < wanted; at = bytes.indexOf(10, at + 1)) {
      if (from + at + 1 < size) spot = { line: spot.line + 1, at: from + at + 1 };
    }
    from += bytes.length;
  }
  return spot;
}

/** Makes a browser keep it under this name instead of showing it. */
export const attachment = (name: string) => `attachment; filename*=UTF-8''${encodeURIComponent(name.toWellFormed()).replace(/['()*]/g, (sign) => `%${sign.charCodeAt(0).toString(16)}`)}`;

/** The bytes themselves, for pictures, players and downloads. */
export async function sendFile(places: Places, place: Place, asked: IncomingHttpHeaders, download: boolean): Promise<Answered> {
  const { handle, stats } = await places.open(place);
  try {
    const { size, mtimeMs, ino } = stats;
    const media = await mediaOf(handle, place.path);
    const name = path.basename(place.path).normalize('NFC');
    const etag = `"${ino.toString(36)}-${mtimeMs.toString(36)}-${size.toString(36)}"`;
    const headers: OutgoingHttpHeaders = {
      'content-type': media?.[1] ?? 'application/octet-stream',
      'cache-control': 'private, no-cache',
      'accept-ranges': 'bytes',
      etag,
      // Opened by its own address an SVG would be a page of ours, with scripts; a PDF has to stand in a frame of ours to be seen.
      'content-security-policy': media?.[0] === 'pdf' ? "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'" : "sandbox; default-src 'none'; style-src 'unsafe-inline'",
      ...((download || !media) && { 'content-disposition': attachment(name) }),
    };
    if (asked['if-none-match']?.split(/,\s*/).includes(etag)) {
      await handle.close();
      return { status: 304, headers };
    }
    const mayPart = !asked['if-range'] || asked['if-range'] === etag;
    const part = mayPart ? rangeOf(asked.range, size) : null;
    if (part === 'none') {
      await handle.close();
      return { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } };
    }
    const { from, to } = part ?? { from: 0, to: size - 1 };
    const length = to - from + 1;
    const partHeaders = part && { 'content-range': `bytes ${from}-${to}/${size}` };
    return { status: part ? 206 : 200, headers: { ...headers, ...partHeaders, 'content-length': length }, body: streamOf(handle, from, length) };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

/** Closes the file at its end. Less than was promised is an error: half a file must not look like a whole one. */
export function streamOf(handle: FileHandle, from: number, length: number): Transform {
  let left = length;
  const counted = new Transform({
    transform(piece: Buffer, _, next) {
      left -= piece.length;
      next(null, piece);
    },
    flush: (end) => end(left > 0 ? new Error('The file became shorter while it was read') : null),
  });
  if (length === 0) {
    void handle.close();
    return counted.end();
  }
  const source = handle.createReadStream({ start: from, end: from + length - 1 });
  source.on('error', (error) => counted.destroy(error));
  counted.on('close', () => source.destroy());
  return source.pipe(counted);
}

/** Null: the whole file, also for what is not understood and for several parts at once. */
function rangeOf(asked: string | undefined, size: number): { from: number; to: number } | 'none' | null {
  const [, first = '', last = ''] = asked?.match(/^bytes=(\d*)-(\d*)$/) ?? [];
  if (first === '' && last === '') return null;
  if (first !== '' && last !== '' && Number(first) > Number(last)) return null;
  const from = first === '' ? Math.max(0, size - Number(last)) : Number(first);
  const to = first === '' || last === '' ? size - 1 : Math.min(Number(last), size - 1);
  return from > to ? 'none' : { from, to };
}
