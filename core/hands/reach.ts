import type { Readable } from 'node:stream';
import { Trouble, type Master, type Running } from '../machines/ssh.ts';

/** What a script said once it had ended. */
export interface Answered {
  code: number;
  out: Buffer;
  said: string;
}
export interface HowLong {
  /** What follows the lines. */
  body?: Buffer;
  /** Milliseconds until nobody waits for it any more. */
  within?: number;
  /** Bytes of its answer until nobody wants more. */
  most?: number;
}

/** A name or a text as one line of what a script reads: it takes it apart again itself (`take` in `scripts.ts`), and no shell ever reads it as a word of its own. */
function asLine(text: string): string {
  if (text.includes('\0')) throw new Error('A name or a command cannot hold a zero byte.');
  return `${text.replaceAll('\\', '\\\\').replaceAll('\n', '\\n')}\n`;
}

/** `sshd` lets ten in over one connection, and one of them is the connection itself. */
const mostAtOnce = 8;

export type Reach = ReturnType<typeof reachOn>;

/** The way to run scripts of ours on another computer. `master` null: it is out of reach. `name`: how the person calls it. */
export function reachOn(master: () => Pick<Master, 'start'> | null, name: () => string) {
  let atWork = 0;
  const waiting: (() => void)[] = [];
  const over = () => {
    atWork--;
    waiting.shift()?.();
  };

  /** Begins a script that reads these lines first. Its input stays open. */
  async function start(script: string, lines: string[]): Promise<Running> {
    const said = lines.map(asLine).join('');
    if (atWork >= mostAtOnce) await new Promise<void>((resolve) => waiting.push(resolve));
    const mine = master();
    if (!mine) {
      // Whoever waits behind this one hears the same.
      waiting.shift()?.();
      throw new Away(`${name()} is out of reach.`);
    }
    atWork++;
    const running = mine.start(script);
    running.over.then(over, over);
    running.in.write(said);
    return running;
  }

  return {
    name,
    start,
    /** Runs a script to its end. Rejects with `Away` when nobody knows how it went. */
    async ask(script: string, lines: string[], { body, within = 60_000, most = 16 * 1024 * 1024 }: HowLong = {}): Promise<Answered> {
      const running = await start(script, lines);
      const late = setTimeout(() => running.drop(), within);
      try {
        running.in.end(body);
        const [out, said, code] = await Promise.all([all(running.out, most, running.drop), all(running.said, 64 * 1024), running.over.catch((error: Error) => { throw new Away(error.message, true); })]);
        if (code === null) throw new Away(`${name()} did not answer within ${Math.round(within / 1000)} seconds, or said too much.`, true);
        return { code, out, said: String(said) };
      } finally {
        clearTimeout(late);
      }
    },
  };
}

/** The other computer is out of reach, or went in the middle: nobody knows what was done there. */
export class Away extends Trouble {
  /** Something had begun over there. */
  hasBegun: boolean;
  constructor(words: string, hasBegun = false) {
    super('away', words);
    this.hasBegun = hasBegun;
  }
}

/** Everything a stream says. What is more than `most` is left out, and `stop` is called. */
async function all(stream: Readable, most: number, stop = () => {}): Promise<Buffer> {
  const pieces: Buffer[] = [];
  let bytes = 0;
  try {
    for await (const piece of stream) {
      bytes += piece.length;
      if (bytes <= most) pieces.push(piece);
      else stop();
    }
  } catch {
    // It was let go of, or the line broke: `over` tells which.
  }
  return Buffer.concat(pieces);
}
