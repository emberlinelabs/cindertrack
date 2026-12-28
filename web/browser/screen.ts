// The line to a screen that stands elsewhere: a window of the browser, or a simulator. It brings pictures and takes hands, and comes back by itself.

import type { FromScreen, PictureWords, Size, ToScreen } from '../../protocol/browser.ts';
import { lineTo, type LinkState } from '../shells/link.ts';

export type Shows = (picture: ImageBitmap, words: PictureWords) => void;
export type Screen = ReturnType<typeof openScreen>;

/** The words before a picture, and the picture. */
export function read(bytes: Uint8Array<ArrayBuffer>): { words: PictureWords; jpeg: Uint8Array<ArrayBuffer> } {
  const end = 4 + new DataView(bytes.buffer, bytes.byteOffset).getUint32(0);
  return { words: JSON.parse(new TextDecoder().decode(bytes.subarray(4, end))), jpeg: bytes.subarray(end) };
}

const same = (a: Size | null, b: Size) => a !== null && (Object.keys(b) as (keyof Size)[]).every((name) => a[name] === b[name]);
/** An edge that is dragged is followed once it rests: each size draws the whole page anew. */
const rest = 120;

/** `hasWindows`: there are several behind the line, and one of them is looked at. */
export function openScreen(where: string, { hasWindows = true, ...parts }: { hear(tell: ToScreen): void; state(state: LinkState): void; hasWindows?: boolean }) {
  let shows: Shows | null = null;
  let window: number | null = null;
  let size: Size | null = null;
  let resting: ReturnType<typeof setTimeout> | undefined;

  let owes = false;
  let isResting = false;

  const isSeen = () => !isResting && document.visibilityState === 'visible';
  const say = (words: FromScreen) => line.say(JSON.stringify(words));
  /** Nothing is filmed for a page nobody sees: neither does it look, nor does it ask for the next picture. A simulator knows only the latter. */
  const look = () => {
    if (hasWindows) say({ type: 'look', window: isSeen() ? window : null });
    if (size && window !== null && isSeen()) say({ type: 'size', ...size });
    if (owes) got();
  };
  const got = () => {
    owes = !isSeen();
    if (!owes) say({ type: 'got' });
  };

  parts.state('connecting');
  const line = lineTo<ToScreen>(where, {
    opened() {
      parts.state('live');
      look();
    },
    heard: parts.hear,
    printed(bytes) {
      const { words, jpeg } = read(bytes);
      createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' })).then(
        (picture) => {
          // One of the window before may have been on its way.
          if (words.window === undefined || words.window === window) shows?.(picture, words);
          picture.close();
        },
        () => {},
      ).finally(got);
    },
    away: (isOver) => parts.state(isOver ? 'refused' : 'away'),
  });
  document.addEventListener('visibilitychange', look);

  return {
    say,
    /** Who draws the pictures. */
    show(next: Shows | null): void {
      shows = next;
    },
    /** From now on this window, also after the line broke. Its size is told anew: another screen may have changed it. */
    look(next: number | null): void {
      window = next;
      size = null;
      clearTimeout(resting);
      look();
    },
    /** `again`: also when it was told before, because another screen has told another one since. */
    size(next: Size, again = false): void {
      if (same(size, next) && !again) return;
      const isFirst = size === null;
      size = next;
      clearTimeout(resting);
      resting = setTimeout(() => window !== null && isSeen() && say({ type: 'size', ...next }), isFirst ? 0 : rest);
    },
    /** It stands in a panel that is not on the screen now. */
    rest(is: boolean): void {
      isResting = is;
      look();
    },
    close(): void {
      clearTimeout(resting);
      document.removeEventListener('visibilitychange', look);
      line.close();
    },
  };
}
