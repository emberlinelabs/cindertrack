import { logos } from '../parts/logos/index.ts';
import type { Figure } from './figures.ts';

/** Where a picture stands: beside the lines of a list, each figure at the height of its own. */
export interface Room {
  wide: number;
  high: number;
  /** From one line to the next, the least there is. */
  step: number;
  /** Where the first line begins, and the middle of all of them. */
  top: number;
  middle: number;
  isSmall: boolean;
  isTray: boolean;
}
export interface Kid {
  figure: Figure;
  /** The middle of its line. */
  y: number;
  /** Whoever called it; null: the agent of the chat. */
  from: Kid | null;
  /** What it was at, the newest last. */
  heard: string[];
}
/** What a style does with what happens. Whatever takes time gives back a promise; `stand` says how it is without any of that. */
export interface Drawing {
  /** The least time between two acts of one figure that are shown, in milliseconds. */
  rest: number;
  /** Where everybody is now, whoever is new among them. `figures`: all there are, also those that have no line to stand beside now. */
  place(room: Room, kids: Kid[], figures: Figure[]): void;
  stand(kid: Kid): void;
  come(kid: Kid): Promise<unknown>;
  act(kid: Kid): void;
  ask(kid: Kid): Promise<unknown>;
  answer(kid: Kid): Promise<unknown>;
  done(kid: Kid): Promise<unknown>;
  /** Its line is gone. `isEnd`: because it ended, and its result comes home. */
  leave(kid: Kid, isEnd: boolean): Promise<unknown>;
  /** Everybody is through. */
  end(): void;
}

export const mix = (a: number, b: number, p: number): number => a + (b - a) * p;
export const clamp = (x: number, low = 0, high = 1): number => Math.min(high, Math.max(low, x));
export function make<Name extends keyof HTMLElementTagNameMap>(name: Name, look: string, into?: Element): HTMLElementTagNameMap[Name] {
  const it = document.createElement(name);
  if (look) it.className = look;
  into?.append(it);
  return it;
}
/** The mark of an agent, as `<Logo>` draws it. */
export function markOf(agent: string, into: Element): HTMLElement {
  const it = make('span', 'logo', into);
  const known = logos[agent];
  if (!known) it.textContent = agent.charAt(0).toUpperCase();
  else {
    it.dataset.of = agent;
    if (known.tint) it.dataset.tint = '';
    for (const [name, value] of [['--day', `url("${known.day}")`], ['--night', `url("${known.night ?? known.day}")`], ['--fit', `${known.fit}%`]] as const) it.style.setProperty(name, value);
  }
  return it;
}

/** Soft out, for what comes to rest; and for what goes from one place to another. */
export const settles = 'cubic-bezier(0.23, 1, 0.32, 1)';
export const travels = 'cubic-bezier(0.45, 0, 0.55, 1)';

export interface Stage {
  host: HTMLElement;
  leader: { agent: string; name: string };
  isNight: boolean;
  isRtl: boolean;
  /** Nothing moves now: nobody sees it, or the reader wants it so. */
  isStill(): boolean;
  /** The browser moves it by itself, off the page's own thread: nothing of ours runs until it is there. */
  run(it: Element, frames: Keyframe[], options: KeyframeAnimationOptions): Promise<void>;
  /** Drawn picture by picture, only while something is born. */
  grow(ms: number, draw: (part: number) => void): Promise<void>;
}

/** Battery that is all but empty; only Chromium tells. One question for all pictures. */
let isEmpty = false;
let isAsked = false;
function askBattery(): void {
  if (isAsked) return;
  isAsked = true;
  void (navigator as { getBattery?(): Promise<EventTarget & { level: number; charging: boolean }> }).getBattery?.().then((found) => {
    const look = () => { isEmpty = !found.charging && found.level <= 0.2; };
    for (const what of ['levelchange', 'chargingchange']) found.addEventListener(what, look);
    look();
  }).catch(() => {});
}

export function createStage(of: Pick<Stage, 'host' | 'leader' | 'isNight' | 'isRtl'>, isSeen: () => boolean): Stage {
  askBattery();
  const less = matchMedia('(prefers-reduced-motion: reduce)');
  const isStill = () => less.matches || isEmpty || document.visibilityState !== 'visible' || !isSeen();
  return {
    ...of,
    isStill,
    run: (it, frames, options) => (isStill() ? Promise.resolve() : it.animate(frames, options).finished.then(() => {}, () => {})),
    grow(ms, draw) {
      if (isStill()) { draw(1); return Promise.resolve(); }
      return new Promise((done) => {
        const from = performance.now();
        const step = () => {
          const part = isStill() ? 1 : clamp((performance.now() - from) / ms);
          draw(part);
          if (part < 1) requestAnimationFrame(step); else done();
        };
        step();
      });
    },
  };
}
