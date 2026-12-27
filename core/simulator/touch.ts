import { execFile } from 'node:child_process';

import type { Hand } from '../../protocol/browser.ts';

/** A place on the screen, as shares of its width and height from the upper left. */
export interface Share { x: number; y: number }
/** The points of the screen, as an app counts them. */
export interface Points { width: number; height: number }

/** What a hand does on a phone, in the words of AXe (https://github.com/cameroncooke/AXe): a program the person installs, as simctl has no way to touch. */
export type AxeRun = (words: string[], input?: string) => Promise<string>;
export const axeHere: AxeRun = (words, input) =>
  new Promise((resolve, reject) => {
    // A core that was started at login may not know where Homebrew puts its programs.
    const env = { ...process.env, PATH: `${process.env.PATH ?? ''}:/opt/homebrew/bin:/usr/local/bin` };
    const child = execFile('axe', words, { env, timeout: 30_000, encoding: 'utf8' }, (error, output, said) => (error ? reject(Object.assign(error, { said: said.trim().split('\n').at(-1) })) : resolve(output)));
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });

const placeIn = ({ width, height }: Points, { x, y }: Share) => {
  const within = (share: number, most: number) => String(Math.round(Math.min(Math.max(share, 0), 1) * (most - 1)));
  return [within(x, width), within(y, height)] as const;
};

export function touchWords(size: Points, at: Share, held = 0): string[] {
  const [x, y] = placeIn(size, at);
  // A press that stays: long presses open menus.
  return held > 0.4 ? ['touch', '-x', x, '-y', y, '--down', '--up', '--delay', held.toFixed(1)] : ['tap', '-x', x, '-y', y];
}
export function swipeWords(size: Points, from: Share, to: Share, seconds = 0.3): string[] {
  const [[x, y], [toX, toY]] = [placeIn(size, from), placeIn(size, to)];
  return ['swipe', '--start-x', x, '--start-y', y, '--end-x', toX, '--end-y', toY, '--duration', Math.min(Math.max(seconds, 0.1), 3).toFixed(1)];
}

/** Numbers of keys as USB has them. */
export const phoneKeys: Record<string, string> = { Enter: '40', Escape: '41', Backspace: '42', Tab: '43', ArrowRight: '79', ArrowLeft: '80', ArrowDown: '81', ArrowUp: '82' };

/** So far, as a share of the width, a finger may move and still have pressed. */
const still = 0.025;
/** What is typed or scrolled within this time goes in one. */
const together = 90;

export interface PhoneHands {
  touch(at: Share, held: number): Promise<void>;
  swipe(from: Share, to: Share, seconds: number): Promise<void>;
  type(text: string): Promise<void>;
  key(name: string): Promise<void>;
}

/** One person's hands on the picture of a phone, which come as they do for a page (`HandSchema`), one after the other. `size`: of the picture, in the measure the hands are told in. */
export function handsOnPhone(hands: PhoneHands, size: () => Points | null, failed: (error: Error) => void) {
  let down: (Share & { at: number }) | null = null;
  let typed = '';
  let turned: (Share & { dx: number; dy: number }) | null = null;
  let timer: NodeJS.Timeout | undefined;
  let line: Promise<unknown> = Promise.resolve();
  let waiting = 0;
  const go = (work: () => Promise<void>) => {
    // Whoever is far behind the hands does what nobody wants any more.
    if (waiting > 20) return;
    waiting++;
    line = line.then(work).catch(failed).finally(() => void waiting--);
  };
  function flush(): void {
    clearTimeout(timer);
    timer = undefined;
    const [text, wheel] = [typed, turned];
    [typed, turned] = ['', null];
    if (text) go(() => hands.type(text));
    if (wheel) go(() => hands.swipe(wheel, { x: wheel.x - wheel.dx, y: wheel.y - wheel.dy }, 0.2));
  }
  const soon = () => void (timer ??= setTimeout(flush, together));

  return {
    do(hand: Hand): void {
      const its = size();
      if (!its) return;
      const share = ({ x, y }: Share) => ({ x: x / its.width, y: y / its.height });
      switch (hand.type) {
        case 'press': {
          if (hand.button !== 'left') return;
          if (hand.down) return void (down = { ...share(hand), at: performance.now() });
          const [from, to] = [down, share(hand)];
          down = null;
          if (!from) return;
          flush();
          const [far, seconds] = [Math.hypot((to.x - from.x) * its.width, (to.y - from.y) * its.height), (performance.now() - from.at) / 1000];
          return go(() => (far < still * its.width ? hands.touch(from, seconds) : hands.swipe(from, to, seconds)));
        }
        case 'wheel': {
          const { x, y } = share(hand);
          const [dx, dy] = [hand.dx / its.width, hand.dy / its.height];
          turned = turned ? { ...turned, dx: turned.dx + dx, dy: turned.dy + dy } : { x, y, dx, dy };
          return soon();
        }
        case 'text':
        case 'paste':
          typed += hand.text;
          return soon();
        case 'key':
          if (!hand.down) return;
          if ([...hand.key].length === 1) {
            typed += hand.key;
            return soon();
          }
          if (!phoneKeys[hand.key]) return;
          flush();
          return go(() => hands.key(hand.key));
      }
    },
    letGo(): void {
      clearTimeout(timer);
    },
  };
}
