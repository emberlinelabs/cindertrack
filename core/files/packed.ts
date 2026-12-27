import type { FileHandle } from 'node:fs/promises';
import type { Packed } from '../../protocol/files.ts';
import { Refusal } from '../refusal.ts';
import type { Place, Places } from './places.ts';

const most = 10_000;
/** The list stands at the end of the file: 10,000 long names fit in it many times over. */
const largestList = 32 * 1024 * 1024;
const [endSign, wideEndSign, wideSpotSign, entrySign] = [0x06054b50, 0x06064b50, 0x07064b50, 0x02014b50];

/** What is in a ZIP, from the list at its end. Nothing is unpacked, and nothing in the list is trusted: a name is only words here. */
export async function packedIn(places: Places, place: Place): Promise<Packed> {
  const { handle, stats } = await places.open(place);
  try {
    const { at, bytes, count } = await listOf(handle, stats.size);
    const list = await readAt(handle, at, bytes);
    const entries: Packed['entries'] = [];
    let spot = 0;
    while (entries.length < Math.min(count, most) && spot + 46 <= list.length && list.readUInt32LE(spot) === entrySign) {
      const [nameLength, extraLength, wordsLength] = [list.readUInt16LE(spot + 28), list.readUInt16LE(spot + 30), list.readUInt16LE(spot + 32)];
      const name = list.subarray(spot + 46, spot + 46 + nameLength);
      const extra = list.subarray(spot + 46 + nameLength, spot + 46 + nameLength + extraLength);
      const [flags, size] = [list.readUInt16LE(spot + 8), list.readUInt32LE(spot + 24)];
      entries.push({ name: nameOf(name, (flags & 0x800) !== 0), size: size === 0xffffffff ? (wideSize(extra) ?? size) : size, at: timeOf(list.readUInt16LE(spot + 14), list.readUInt16LE(spot + 12)), isLocked: (flags & 1) !== 0 });
      spot += 46 + nameLength + extraLength + wordsLength;
    }
    if (count > 0 && entries.length === 0) throw broken();
    return { entries, count };
  } finally {
    await handle.close();
  }
}

const broken = () => new Refusal(422, 'no-archive', 'This archive is damaged, or it is no ZIP.');

/** Where the list lies. Behind its end only a remark of up to 64 KB may stand. */
async function listOf(handle: FileHandle, size: number): Promise<{ at: number; bytes: number; count: number }> {
  const length = Math.min(size, 22 + 0xffff);
  const tail = await readAt(handle, size - length, length);
  let end = tail.length - 22;
  while (end >= 0 && tail.readUInt32LE(end) !== endSign) end--;
  if (end < 0) throw broken();
  let [count, bytes] = [tail.readUInt16LE(end + 10), tail.readUInt32LE(end + 12)];
  // Counted back from its end: before an archive a program may stand that unpacks it.
  let at = size - length + end - bytes;
  // Over 4 GB or 65,535 files the real numbers stand in a second end, and a line before the first says where that is.
  if ((count === 0xffff || bytes === 0xffffffff || tail.readUInt32LE(end + 16) === 0xffffffff) && end >= 20 && tail.readUInt32LE(end - 20) === wideSpotSign) {
    const wide = await readAt(handle, Number(tail.readBigUInt64LE(end - 12)), 56);
    if (wide.length < 56 || wide.readUInt32LE(0) !== wideEndSign) throw broken();
    [count, bytes, at] = [Number(wide.readBigUInt64LE(32)), Number(wide.readBigUInt64LE(40)), Number(wide.readBigUInt64LE(48))];
  }
  if (at < 0 || at + bytes > size) throw broken();
  return { at, bytes: Math.min(bytes, largestList), count };
}

async function readAt(handle: FileHandle, at: number, length: number): Promise<Buffer> {
  if (!Number.isSafeInteger(at) || at < 0) throw broken();
  const bytes = Buffer.alloc(length);
  const { bytesRead } = await handle.read(bytes, 0, length, at);
  return bytes.subarray(0, bytesRead);
}

/** Old archives do not say how a name is written; what is no UTF-8 is read as Windows would. */
function nameOf(bytes: Buffer, isUtf8: boolean): string {
  try {
    return new TextDecoder('utf-8', { fatal: !isUtf8 }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function wideSize(extra: Buffer): number | null {
  for (let at = 0; at + 4 <= extra.length; at += 4 + extra.readUInt16LE(at + 2)) if (extra.readUInt16LE(at) === 1 && at + 12 <= extra.length) return Number(extra.readBigUInt64LE(at + 4));
  return null;
}

/** As the clock on the wall of whoever packed it said, for there is no zone. Null: none was written. */
function timeOf(day: number, time: number): string | null {
  const [year, month, date] = [1980 + (day >> 9), (day >> 5) & 15, day & 31];
  if (month < 1 || month > 12 || date < 1) return null;
  const two = (value: number) => String(value).padStart(2, '0');
  return `${year}-${two(month)}-${two(date)}T${two(time >> 11)}:${two((time >> 5) & 63)}`;
}
