import type { Readable } from 'node:stream';

/**
 * What is being sent, piece by piece. Whoever stops in the middle, for it is too long or the disk is full, does not end the connection by that:
 * what still comes is let go. Else the next thing the page asks on the same connection would never be read, nor answered.
 */
export async function* piecesOf(sent: Readable): AsyncGenerator<Buffer> {
  let isWhole = false;
  try {
    for await (const piece of sent.iterator({ destroyOnReturn: false })) yield piece as Buffer;
    isWhole = true;
  } finally {
    if (!isWhole) sent.resume();
  }
}
