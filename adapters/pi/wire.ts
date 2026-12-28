import type { Readable, Writable } from 'node:stream';

/** One JSON object a line, as several agents speak over their pipes. Nothing here knows an agent. */

export type JsonRecord = { [key: string]: unknown };

const LF = 10;

export function parse(line: Buffer): JsonRecord | null {
  try {
    const value: unknown = JSON.parse(line.toString('utf8'));
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : null;
  } catch {
    return null;
  }
}

/**
 * Lines end at LF only: U+2028 may stand in a text, and Node's `readline` would cut there. What is not a JSON object is left out, and so is
 * a line of more than `limit` bytes. A last line without an end is read if it is whole.
 */
export function readRecords(from: Readable, take: (record: JsonRecord) => void, limit = 32 * 1024 * 1024): void {
  let parts: Buffer[] = [];
  let length = 0;
  const add = (part: Buffer) => {
    length += part.length;
    if (length > limit) parts = [];
    else parts.push(part);
  };
  const finish = () => {
    const record = length > limit ? null : parse(Buffer.concat(parts));
    parts = [];
    length = 0;
    if (record) take(record);
  };
  from.on('data', (chunk: Buffer) => {
    let start = 0;
    for (let end = chunk.indexOf(LF); end >= 0; end = chunk.indexOf(LF, start)) {
      add(chunk.subarray(start, end));
      finish();
      start = end + 1;
    }
    add(chunk.subarray(start));
  });
  from.on('end', finish);
}

/** Resolves when the other side's pipe has taken it. */
export function writeRecord(to: Writable, record: JsonRecord): Promise<void> {
  return new Promise((resolve, reject) => {
    to.write(`${JSON.stringify(record)}\n`, (error) => (error ? reject(error) : resolve()));
  });
}
