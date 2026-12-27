import { readFileSync, statSync } from 'node:fs';

import { mostPicture, type Attachment } from '../protocol/events.ts';

/** The first bytes tell what a picture is; its name may be wrong. */
export function kindOf(head: Buffer): { mime: string; ending: string } | null {
  if (head.subarray(1, 4).toString('latin1') === 'PNG') return { mime: 'image/png', ending: 'png' };
  if (head[0] === 0xff && head[1] === 0xd8) return { mime: 'image/jpeg', ending: 'jpg' };
  if (head.subarray(0, 3).toString('latin1') === 'GIF') return { mime: 'image/gif', ending: 'gif' };
  if (head.subarray(8, 12).toString('latin1') === 'WEBP') return { mime: 'image/webp', ending: 'webp' };
  return null;
}

/**
 * A picture that stands in the agent's own file of a chat and nowhere else: its path is a `data:` address. Told only by `readOutside` and
 * `outsidePage`, with the words it came with; the core gives it a file when the chat becomes ours (`core/chats/outside.ts`).
 */
export const inline = (mime: string, base64: string): Attachment =>
  ({ name: `image.${/^image\/(\w+)/.exec(mime)?.[1] ?? 'png'}`, mime, path: `data:${mime};base64,${base64}`, bytes: Buffer.byteLength(base64, 'base64') });

/** Its longer side, as it stands in the picture itself. NaN: it does not say. */
function sideOf(bytes: Buffer, mime: string): number {
  if (bytes.length < 30) return NaN;
  if (mime === 'image/png') return Math.max(bytes.readUInt32BE(16), bytes.readUInt32BE(20));
  if (mime === 'image/gif') return Math.max(bytes.readUInt16LE(6), bytes.readUInt16LE(8));
  if (mime === 'image/webp') {
    const way = bytes.toString('latin1', 12, 16);
    if (way === 'VP8X') return Math.max(bytes.readUIntLE(24, 3), bytes.readUIntLE(27, 3)) + 1;
    if (way === 'VP8 ') return Math.max(bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff);
    const both = bytes.readUInt32LE(21);
    return Math.max(both & 0x3fff, (both >>> 14) & 0x3fff) + 1;
  }
  // From one part to the next: a small picture of the picture, with a size of its own, may lie within the first.
  for (let at = 2; at + 9 < bytes.length && bytes[at] === 0xff; at += 2 + bytes.readUInt16BE(at + 2)) {
    // They may be filled up with 0xff in front.
    while (at + 9 < bytes.length && bytes[at + 1] === 0xff) at++;
    const part = bytes[at + 1]!;
    if (part >= 0xc0 && part <= 0xcf && part !== 0xc4 && part !== 0xc8 && part !== 0xcc) return Math.max(bytes.readUInt16BE(at + 5), bytes.readUInt16BE(at + 7));
  }
  return NaN;
}

/**
 * The picture as it may go into a talk, or null: then its file is named, and the agent reads it with its own tool. A talk sends all its pictures
 * again each time, so one that is refused, for its size or because it is another kind than it says, would end the chat for good. Throws when the
 * file is gone: that is for the person to know.
 */
export function pictureOf({ mime, path }: Pick<Attachment, 'mime' | 'path'>): { mime: string; bytes: Buffer } | null {
  if (!mime.startsWith('image/')) return null;
  if (statSync(path).size > mostPicture.bytes) return null;
  const bytes = readFileSync(path);
  const kind = kindOf(bytes);
  return kind && sideOf(bytes, kind.mime) <= mostPicture.side ? { mime: kind.mime, bytes } : null;
}
