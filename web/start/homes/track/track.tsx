import { useEffect, useRef } from 'react';
import type { GroundProps } from '../living.ts';
import { openMoving } from '../moving.ts';
import { advanceTrackRunners, drawTrackPicture, heapLumps, layOutCinderTrack, lightTrackFire, REST_ALONG, strollOn, syncTrackRunners, type CinderTrackLayout, type CinderTrackView, type TrackFire, type TrackRunner } from './drawing.ts';
import './track.css';
import '../asleep.css';

/** Kept while the page is loaded: each new chat opens the home page again, and the runners go on from where they were. */
const runners = new Map<string, TrackRunner>();
let strolled = REST_ALONG;

/** A runner moves with every picture of a 60 Hz screen and every second one of a 120 Hz screen; at half of that it is seen to jump. A lone ember that strolls needs fewer. */
const runningGap = 13;
const restingGap = 30;
/** How long the fire takes to come to rest when the page falls asleep, and to get going again. */
const easeSeconds = 1.2;
/** A large screen costs no more than a laptop. */
const mostPixels = 1_600_000;
/** So long the page must keep its size before the track is drawn again: a column that is dragged changes it all the time. */
const settleTime = 120;

/**
 * A running track of coals, on which every chat at work is an ember with a burning tail. `ground` lies at the foot of
 * the page, `bend` goes round the greeting and the box as the C of the logo. A chat that waits for the person stands
 * and beats; with none at work one ember strolls along.
 */
export function Track({ living, view }: GroundProps & { view: CinderTrackView }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLCanvasElement>(null);
  const fireRef = useRef<HTMLCanvasElement>(null);
  const drawOnce = useRef<(() => void) | null>(null);

  // The list changes with every word of an agent; a page that sleeps draws only when somebody comes, asks or goes.
  const who = living.map(({ id, asks }) => `${id} ${asks}`).join();
  useEffect(() => {
    syncTrackRunners(runners, living);
    drawOnce.current?.();
  }, [who]);

  useEffect(() => {
    const root = rootRef.current!;
    const home = root.closest<HTMLElement>('.home')!;
    const [track, fireCanvas] = [trackRef.current!, fireRef.current!];
    let layout: CinderTrackLayout | null = null;
    let fire: TrackFire | null = null;
    let drawnFor = '';
    let rest = 0;
    let before = performance.now();
    let settling: ReturnType<typeof setTimeout> | undefined;
    let kindling: ReturnType<typeof setTimeout> | undefined;
    // How fast everything goes, from 0 (at rest) to 1, and the seconds gone by at that pace: beats and sparks go by them.
    let pace = 1;
    let clock = 0;
    // An ember still lights up or burns out: the page does not rest before it is done.
    let isFading = false;

    // At rest every ember stands at its full light. The clock stands too: chats that say the same again leave the same picture.
    const draw = (now: number, isOnce: boolean) => {
      // The time it slept is no time gone by: the first picture after it would jump.
      const passed = isOnce ? Infinity : Math.min(pace > 0 ? 0.1 : 0.02, Math.max(0, (now - before) / 1000));
      before = now;
      pace = isOnce ? 0 : Math.min(1, Math.max(0, pace + (moving.mayMove() ? passed : -passed) / easeSeconds));
      if (pace > 0) clock += passed * pace;
      isFading = false;
      if (!layout || !fire) return;
      advanceTrackRunners(runners, layout, passed, pace);
      isFading = [...runners.values()].some(({ power, isLeaving }) => isLeaving || power < 1);
      const isResting = [...runners.values()].every(({ isLeaving }) => isLeaving);
      rest = Math.min(1, Math.max(0, rest + (isResting ? passed : -passed) / 0.8));
      const breath = 1 - 0.14 * pace * (1 - Math.cos((clock / 5.2) * 2 * Math.PI));
      if (rest > 0) strolled = strollOn(strolled, layout, passed, pace);
      fire.draw(runners.values(), { along: strolled, power: rest * 0.7 * breath }, clock, pace);
    };

    /** Lays the track out around the greeting and the box and draws its pictures, when either has moved. */
    const build = () => {
      const box = home.querySelector('.composer');
      const lines = [...home.querySelectorAll('.home-hello > *, .home-now')].map((line) => line.getBoundingClientRect()).filter(({ height }) => height > 0);
      if (!box || lines.length === 0) return;
      // A small picture of the page is the page made smaller: what is measured on the screen is not what it is laid out in.
      const area = root.getBoundingClientRect();
      const small = area.width / root.offsetWidth || 1;
      const place = {
        width: root.offsetWidth,
        height: root.offsetHeight,
        greeting: lines.map((line) => ({ left: Math.round((line.left - area.left) / small), top: Math.round((line.top - area.top) / small), bottom: Math.round((line.bottom - area.top) / small) })),
        boxTop: Math.round((box.getBoundingClientRect().top - area.top) / small),
        isCentred: getComputedStyle(home).getPropertyValue('--is-centred').trim() === '1',
      };
      const isNight = home.hasAttribute('data-night');
      const wanted = JSON.stringify([place, isNight]);
      if (wanted === drawnFor) return;
      drawnFor = wanted;

      fire = null;
      clearTimeout(kindling);
      layout = layOutCinderTrack(view, place);
      root.toggleAttribute('data-track', layout !== null);
      if (!layout) return;
      const laidOut = layout;
      const { bounds } = laidOut;
      const scale = Math.min(devicePixelRatio || 1, 2, Math.sqrt(mostPixels / (bounds.width * bounds.height)));
      const lumps = heapLumps(laidOut);
      const cold = drawTrackPicture(laidOut, lumps, 'cold', scale, isNight);
      if (!cold) return;
      for (const canvas of [track, fireCanvas]) {
        Object.assign(canvas, { width: cold.width, height: cold.height });
        Object.assign(canvas.style, { left: `${bounds.left}px`, top: `${bounds.top}px`, width: `${bounds.width}px`, height: `${bounds.height}px` });
      }
      track.getContext('2d')?.drawImage(cold, 0, 0);
      // The two burning pictures come after this one is seen: all three at once would hold up the first letter on a phone.
      kindling = setTimeout(() => {
        const warm = drawTrackPicture(laidOut, lumps, 'warm', scale, isNight);
        const hot = drawTrackPicture(laidOut, lumps, 'hot', scale, isNight);
        fire = warm && hot && lightTrackFire(fireCanvas, laidOut, warm, hot, scale, isNight);
        drawOnce.current?.();
      });
    };
    const settle = () => {
      clearTimeout(settling);
      settling = setTimeout(build, settleTime);
    };

    const moving = openMoving({ home, seen: root, gapAt: () => (runners.size > 0 ? runningGap : restingGap), draw, changed: build, hasMore: () => pace > 0 || isFading });
    drawOnce.current = moving.drawOnce;
    // The box and the greeting move when the page or anything on it changes its size, and on a phone when the words of the greeting change.
    const sizes = new ResizeObserver(settle);
    for (const element of [home, ...home.querySelectorAll('.home-page, .home-page > *')]) sizes.observe(element);
    const words = new MutationObserver(settle);
    words.observe(home.querySelector('.home-page')!, { childList: true, characterData: true, subtree: true });
    build();
    moving.resume();
    return () => {
      clearTimeout(settling);
      clearTimeout(kindling);
      drawOnce.current = null;
      moving.end();
      sizes.disconnect();
      words.disconnect();
    };
  }, [view]);

  return (
    <div className="home-track" ref={rootRef}>
      <canvas ref={trackRef} />
      <canvas ref={fireRef} />
    </div>
  );
}

export const CinderTrack = (props: GroundProps) => <Track {...props} view="ground" />;
export const EmberBend = (props: GroundProps) => <Track {...props} view="bend" />;
