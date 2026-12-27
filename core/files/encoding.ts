import type { Encoding } from '../../protocol/files.ts';

const marks: [Exclude<Encoding, 'utf-8' | 'unknown'>, Buffer][] = [
  ['utf-8-bom', Buffer.from([0xef, 0xbb, 0xbf])],
  ['utf-16le', Buffer.from([0xff, 0xfe])],
  ['utf-16be', Buffer.from([0xfe, 0xff])],
];

/** By its first bytes; `utf-8` still has to prove itself. Null: this is no text. */
export function encodingOf(head: Buffer): Exclude<Encoding, 'unknown'> | null {
  const marked = marks.find(([, mark]) => head.subarray(0, mark.length).equals(mark));
  if (marked) return marked[0];
  return head.subarray(0, 8000).includes(0) ? null : 'utf-8';
}

export const markOf = (encoding: Encoding) => marks.find(([name]) => name === encoding)?.[1] ?? Buffer.alloc(0);

/** Null: not text at all. */
export function decode(bytes: Buffer): { text: string; encoding: Encoding } | null {
  const encoding = encodingOf(bytes);
  if (!encoding) return null;
  const body = bytes.subarray(markOf(encoding).length);
  try {
    // Exact or not at all: a letter that was put in for a broken one would be written over it.
    return { text: new TextDecoder(encoding === 'utf-8-bom' ? 'utf-8' : encoding, { fatal: true, ignoreBOM: true }).decode(body), encoding };
  } catch {
    return { text: guess(bytes), encoding: 'unknown' };
  }
}

export const guess = (bytes: Buffer) => new TextDecoder('windows-1252').decode(bytes);

export function encode(text: string, encoding: Exclude<Encoding, 'unknown'>): Buffer {
  const wide = encoding === 'utf-16le' || encoding === 'utf-16be';
  const body = Buffer.from(text, wide ? 'utf16le' : 'utf8');
  if (encoding === 'utf-16be') body.swap16();
  return Buffer.concat([markOf(encoding), body]);
}
