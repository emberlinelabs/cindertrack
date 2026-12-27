import { randomUUID } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { crc32, createDeflateRaw } from 'node:zlib';
import { Refusal } from '../refusal.ts';
import { namesIn } from './find.ts';
import type { Place, Places } from './places.ts';
import { streamOf } from './read.ts';

const leftOutName = 'NOT IN THIS ARCHIVE.txt';

/** A folder as an archive without what Git ignores, made while it is sent. Below its limits the plain old form of ZIP is enough. */
export async function zipOf(places: Places, place: Place, { files = 50_000, bytes = 2 * 1024 ** 3 } = {}): Promise<{ name: string; stream: Readable }> {
  if (!(await lstat(place.real)).isDirectory()) throw new Refusal(400, 'not-a-folder', `${place.path} is not a folder.`);
  const { paths, complete } = await namesIn(place.real, files);
  let size = 0;
  for (const name of paths) size += (await lstat(path.join(place.real, name)).catch(() => null))?.size ?? 0;
  if (!complete || size > bytes) {
    throw new Refusal(413, 'too-large', `An archive holds up to ${files} files and ${Math.floor(bytes / 1024 / 1024)} MB. Take a smaller folder.`);
  }
  const name = path.basename(place.real);
  return { name: `${name}.zip`, stream: Readable.from(archive(places, place, name, paths, bytes), { objectMode: false }) };
}

interface Written {
  name: Buffer;
  at: number;
  crc: number;
  packed: number;
  size: number;
  mode: number;
  time: number;
}

async function* archive(places: Places, folder: Place, top: string, paths: string[], most: number): AsyncGenerator<Buffer> {
  const written: Written[] = [];
  const leftOut: string[] = [];
  let at = 0;
  let sum = 0;

  async function* one(name: string, content: Readable, about: Pick<Written, 'mode' | 'time'>): AsyncGenerator<Buffer> {
    const entry: Written = { name: Buffer.from(name), at, crc: 0, packed: 0, size: 0, ...about };
    const begin = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), commonOf(entry, false), entry.name]);
    at += begin.length;
    yield begin;
    const packing = createDeflateRaw();
    content.on('data', (piece: Buffer) => {
      entry.crc = crc32(piece, entry.crc);
      entry.size += piece.length;
    });
    content.on('error', (error) => packing.destroy(error));
    try {
      for await (const piece of content.pipe(packing)) {
        entry.packed += piece.length;
        at += piece.length;
        yield piece;
      }
    } finally {
      content.destroy();
    }
    const end = Buffer.alloc(16);
    end.writeUInt32LE(0x08074b50, 0);
    writeSizes(end, 4, entry);
    at += end.length;
    yield end;
    written.push(entry);
  }

  for (const way of paths) {
    const name = `${top}/${way}`;
    let opened;
    try {
      // By the one way to a file: a link that leads outside is not followed here either.
      opened = await places.open(await places.at(folder.room, path.join(folder.real, way)));
    } catch (error) {
      leftOut.push(`${name}: ${error instanceof Refusal ? error.text : String(error)}`);
      continue;
    }
    const { handle, stats } = opened;
    sum += stats.size;
    // A log may have grown since they were counted.
    if (sum > most) {
      await handle.close();
      throw new Error('The folder became larger than an archive holds');
    }
    yield* one(name, streamOf(handle, 0, stats.size), { mode: stats.mode, time: stats.mtimeMs });
  }
  if (leftOut.length > 0) {
    const taken = paths.includes(leftOutName) ? `${randomUUID()} ` : '';
    yield* one(`${top}/${taken}${leftOutName}`, Readable.from([Buffer.from(`${leftOut.join('\n')}\n`)]), { mode: 0o100644, time: Date.now() });
  }

  const begin = at;
  for (const entry of written) {
    const line = Buffer.alloc(14);
    line.writeUInt32LE((entry.mode << 16) >>> 0, 6);
    line.writeUInt32LE(entry.at, 10);
    // 3: made on Unix, so that the rights count.
    const whole = Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, 20, 3]), commonOf(entry, true), line, entry.name]);
    at += whole.length;
    yield whole;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(written.length, 8);
  end.writeUInt16LE(written.length, 10);
  end.writeUInt32LE(at - begin, 12);
  end.writeUInt32LE(begin, 16);
  yield end;
}

/** What the line before a file and the one in the list at the end have in common: 26 bytes from "version needed" on. */
function commonOf(entry: Written, isKnown: boolean): Buffer {
  const line = Buffer.alloc(26);
  line.writeUInt16LE(20, 0);
  // Sizes come behind the content, names are UTF-8.
  line.writeUInt16LE(0x0808, 2);
  line.writeUInt16LE(8, 4);
  const time = new Date(Math.max(entry.time, Date.UTC(1980, 0, 2)));
  line.writeUInt16LE((time.getHours() << 11) | (time.getMinutes() << 5) | (time.getSeconds() >> 1), 6);
  line.writeUInt16LE(((time.getFullYear() - 1980) << 9) | ((time.getMonth() + 1) << 5) | time.getDate(), 8);
  if (isKnown) writeSizes(line, 10, entry);
  line.writeUInt16LE(entry.name.length, 22);
  return line;
}

function writeSizes(line: Buffer, at: number, { crc, packed, size }: Written): void {
  line.writeUInt32LE(crc, at);
  line.writeUInt32LE(packed, at + 4);
  line.writeUInt32LE(size, at + 8);
}
