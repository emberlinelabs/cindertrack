import { useEffect, useLayoutEffect, useRef, type RefObject, type TouchEvent } from 'react';
import type { VirtualItem } from '@tanstack/react-virtual';
import { glideFrom } from '../parts/glide.ts';
import { lingers } from './hold.ts';

/** Whether lines changed their places. That some only came, as when helpers are folded out, is not that: they would come up under those that glide. */
export function hasMoved(before: string[], now: string[]): boolean {
  if (before.length === now.length && before.every((key, at) => key === now[at])) return false;
  const [was, is] = [new Set(before), new Set(now)];
  const [stayed, stay] = [before.filter((key) => is.has(key)), now.filter((key) => was.has(key))];
  return stay.length === now.length || stayed.some((key, at) => key !== stay[at]);
}

const glidesIn = (list: Element) => [...list.querySelectorAll('[role="listitem"]')].flatMap((line) => line.getAnimations());

/**
 * A line that gets another place glides there and the others follow, so that the eye need not look for it. The place itself stays what it is: this
 * moves `translate` on top of it. What is pressed is what was seen: a mouse that comes finds all in its place, a finger stops them until it has pressed.
 */
export function useGlide(box: RefObject<HTMLElement | null>, keys: string[], drawn: VirtualItem[]) {
  const before = useRef<{ keys: string[]; places: Map<unknown, number> }>({ keys, places: new Map() });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useLayoutEffect(() => {
    const was = before.current;
    before.current = { keys, places: new Map(drawn.map(({ key, start }) => [key, start])) };
    // What the keyboard calls is there at once.
    if (!box.current || was.places.size === 0 || was.keys === keys || !hasMoved(was.keys, keys) || box.current.querySelector(':focus-visible')) return;
    const firstDrawn = was.keys.findIndex((key) => was.places.has(key));
    const moves = drawn.flatMap(({ key, index, start }) => {
      const line = box.current!.querySelector<HTMLElement>(`[data-index="${index}"]`);
      const from = was.places.get(key);
      const old = from === undefined ? was.keys.indexOf(String(key)) : -1;
      if (!line || (from === undefined && old < 0)) return [];
      // It may be under way still; and one that was out of sight comes in over the edge it was behind.
      const under = Number.parseFloat(getComputedStyle(line).translate.split(' ')[1] ?? '') || 0;
      return [{ line, by: from === undefined ? (old < firstDrawn ? -1 : 1) * box.current!.clientHeight : from - start + under }];
    });
    const furthest = Math.max(...moves.map(({ by }) => Math.abs(by)));
    for (const { line, by } of moves) {
      for (const old of line.getAnimations()) old.cancel();
      // The one that goes furthest is the news: it passes over the others, on a ground of its own.
      const leads = Math.abs(by) === furthest;
      const glide = glideFrom(line, by);
      line.toggleAttribute('data-leads', leads && glide !== null);
      if (leads) glide?.addEventListener('finish', () => line.removeAttribute('data-leads'));
    }
  });
  const goOn = ({ currentTarget, touches }: TouchEvent) => {
    // Another finger is still on them.
    if (touches?.length > 0) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { for (const one of glidesIn(currentTarget)) one.play(); }, lingers);
  };
  return {
    onMouseEnter: () => { if (box.current) for (const one of glidesIn(box.current)) one.finish(); },
    onTouchStart: ({ currentTarget }: TouchEvent) => {
      clearTimeout(timer.current);
      for (const one of glidesIn(currentTarget)) one.pause();
    },
    onTouchEnd: goOn,
    onTouchCancel: goOn,
  };
}
