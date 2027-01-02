import { useEffect, useRef, useState, type RefObject } from 'react';

let byKey = false;
for (const [name, is] of [['keydown', true], ['pointerdown', false]] as const) document.addEventListener(name, () => void (byKey = is), true);

/** Two presses in a row are one. */
export const guard = 400;
const below = (part: Element): number => part.scrollHeight - part.clientHeight - part.scrollTop;
const isAtEnd = (part: Element): boolean => below(part) <= 4;
const lineOf = (part: Element): number => parseFloat(getComputedStyle(part).lineHeight) || 20;

/**
 * Nobody agrees to what stood out of sight. `mayAgree` is asked before a yes: a key brings what is further down until its end was seen, and a press is told first
 * how much more there is, unless `pressIsEnough`. `more`: so many lines are to be said beside the buttons. `tell` says it before any press, for a button that
 * names what it leaves unseen.
 */
export function useWhole(root: RefObject<HTMLElement | null>): { mayAgree(pressIsEnough?: boolean): boolean; more: number; tell(): void } {
  const seen = useRef(new WeakSet<Element>());
  const told = useRef(new WeakMap<Element, number>());
  /** `of`: another card or command that takes this place has not been counted. */
  const [more, setMore] = useState<{ of: HTMLElement | null; count: number }>({ of: null, count: 0 });
  const rest = () => (root.current ? [root.current, ...root.current.querySelectorAll('pre, dl, .changes, .brought')] : []).filter((part) => !seen.current.has(part) && !isAtEnd(part));
  const count = () => setMore({ of: root.current, count: rest().reduce((sum, part) => sum + Math.ceil(below(part) / lineOf(part)), 0) });

  useEffect(() => {
    const look = ({ target }: Event) => {
      if (!(target instanceof Element) || !root.current?.contains(target) || !isAtEnd(target)) return;
      seen.current.add(target);
      setMore((now) => (now.count > 0 && rest().length === 0 ? { ...now, count: 0 } : now));
    };
    // It does not rise, but it comes down to what scrolls.
    document.addEventListener('scroll', look, true);
    return () => document.removeEventListener('scroll', look, true);
  }, []);

  return {
    more: more.of === root.current ? more.count : 0,
    tell() {
      if (rest().length > 0) told.current.set(root.current!, performance.now());
      count();
    },
    mayAgree(pressIsEnough = false) {
      const now = performance.now();
      const [first] = rest();
      const last = root.current && told.current.get(root.current);
      if (last != null && now - last < guard) return false;
      if (!first || ((last != null || pressIsEnough) && !byKey)) return true;
      told.current.set(root.current!, now);
      if (byKey) {
        first.scrollTop += Math.max(lineOf(first), first.clientHeight - 2 * lineOf(first));
        if (isAtEnd(first)) seen.current.add(first);
      }
      count();
      return false;
    },
  };
}
