import type { CDPSession } from 'playwright-core';

/** A picture of a screen. Width and height are those of what is shown, in the points a hand is told in, and not of the picture. */
export interface Frame {
  data: Buffer;
  width: number;
  height: number;
}
export type Numbered = Frame & { n: number };

/** Somebody who looks. */
export interface Eye {
  /** The last picture was shown: the next one may come. */
  got(): void;
  leave(): void;
}
interface Looking {
  take(frame: Numbered): void;
  seen: number;
  at: number;
  busy: boolean;
  timer?: NodeJS.Timeout;
}

export const mostASecond = 15;

/**
 * Hands the newest picture to everybody who looks, to each as fast as they take them and never faster than 15 a second. What came in between
 * is left out, and the last one always arrives. `taken` hears each time that one went out.
 */
export function createStage(taken: () => void = () => {}) {
  const eyes = new Set<Looking>();
  let newest: Numbered | null = null;
  let n = 0;

  function hand(eye: Looking): void {
    if (!newest || eye.busy || eye.seen === newest.n || !eyes.has(eye)) return;
    const wait = eye.at + 1000 / mostASecond - performance.now();
    if (wait > 0) {
      eye.timer ??= setTimeout(() => {
        eye.timer = undefined;
        hand(eye);
      }, wait);
      return;
    }
    Object.assign(eye, { busy: true, seen: newest.n, at: performance.now() });
    eye.take(newest);
    taken();
  }

  return {
    show(frame: Frame): void {
      newest = { ...frame, n: ++n };
      for (const eye of eyes) hand(eye);
    },
    look(take: Looking['take']): Eye {
      const eye: Looking = { take, seen: 0, at: Number.NEGATIVE_INFINITY, busy: false };
      eyes.add(eye);
      hand(eye);
      return {
        got() {
          eye.busy = false;
          hand(eye);
        },
        leave() {
          clearTimeout(eye.timer);
          eyes.delete(eye);
        },
      };
    },
    /** Whether anybody waits for a picture. */
    isWanted: () => [...eyes].some(({ busy }) => !busy),
    get size() {
      return eyes.size;
    },
  };
}

/** One message for a picture: four bytes with the length of the words, the words as JSON, the JPEG. */
export function asMessage({ data, ...words }: Numbered & { window?: number }): Buffer {
  const head = Buffer.from(JSON.stringify(words));
  const length = Buffer.alloc(4);
  length.writeUInt32BE(head.length);
  return Buffer.concat([length, head, data]);
}

export type Cast = ReturnType<typeof castOf>;

/** The pictures of one window, made only while somebody looks. `most` says how many dots they may have. */
export function castOf(cdp: CDPSession, most: () => { width: number; height: number }) {
  const owed: number[] = [];
  let missed = false;
  let quiet: NodeJS.Timeout | undefined;
  // The window may be gone, which its own end tells.
  const send = (...words: Parameters<CDPSession['send']>) => void cdp.send(...words).catch(() => {});

  const stage = createStage(() => {
    for (const sessionId of owed.splice(0)) send('Page.screencastFrameAck', { sessionId });
    if (!missed) return;
    clearTimeout(quiet);
    quiet = setTimeout(() => {
      missed = false;
      if (stage.size > 0) begin();
    }, 150);
  });

  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    clearTimeout(quiet);
    owed.push(sessionId);
    // Chrome waits after three, and throws away what changes meanwhile: the end of a movement would never be seen.
    if (owed.length > 2) missed = true;
    stage.show({ data: Buffer.from(data, 'base64'), width: metadata.deviceWidth, height: metadata.deviceHeight });
  });

  /** Also in the middle: it begins with a picture of how it is now. */
  function begin(): void {
    owed.length = 0;
    const { width, height } = most();
    send('Page.stopScreencast');
    send('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: width, maxHeight: height });
  }

  return {
    look(take: (frame: Numbered) => void): Eye {
      const eye = stage.look(take);
      begin();
      return {
        got: eye.got,
        leave() {
          eye.leave();
          if (stage.size > 0) return;
          clearTimeout(quiet);
          send('Page.stopScreencast');
        },
      };
    },
    /** To be called when the window or the wanted dots have another size. */
    again: () => void (stage.size > 0 && begin()),
    get lookers() {
      return stage.size;
    },
  };
}
