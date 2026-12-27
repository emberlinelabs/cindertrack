import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { followsAfter, isLost, placeAfter, type Place, type Row } from './stay.ts';
import { rowAt, startsOf, windowOf } from './window.ts';

/** Where a person was in a chat when they left it. */
export interface Kept {
  follows: boolean;
  /** The row at the top, and how far they had read into it. */
  id: string | null;
  inRow: number;
}

/** What is drawn now: rows `from` to `to`, and how much room the others need before and after them. */
export interface Drawn {
  from: number;
  to: number;
  starts: Float64Array;
  /** The room over the first row is so much larger than its true place, while a finger moves the page. */
  shift: number;
}

export interface Reading {
  box: RefObject<HTMLDivElement | null>;
  drawn: Drawn;
  /** The row at the top of the view. */
  topRow: number;
  /** The end is out of sight: a way there is offered. */
  isAway: boolean;
  /** What was read stands further up than what is there: the page waits at the top until older rows bring it. */
  isLost: boolean;
  toEnd(): void;
  /** Before something opens or closes: this row stays where it is. */
  hold(id: string): void;
  /** Goes to a row and holds it in view until a hand moves the page; one that is not there yet is waited for. `whole`: what in it is to be seen down to its end, if there is room. */
  goTo(id: string, whole?: string): void;
  place(): Kept;
}

const settled = 140;

/**
 * Draws a long list in the browser's own flow, only what is in view of it, and keeps what is being read where it is.
 * `headOf` names the row that stays over another one, or -1.
 * The first and the last of `rows` stand over and under all others, whatever these are.
 * `isMissed`: what is new in `rows` came while nobody looked, and even who follows the end is left where they were. `isWhole`: nothing older can come.
 * Every element with `data-row` inside the box is measured before it is painted; `stay.ts` says where the page has to stand then.
 */
export function useStay(rows: { id: string; guess: number }[], first: Kept, headOf: (index: number) => number, { isMissed = false, isWhole = true } = {}): Reading {
  const box = useRef<HTMLDivElement>(null);
  const headUnder = useRef(headOf);
  headUnder.current = headOf;
  const [, draw] = useReducer((count: number) => count + 1, 0);
  const own = useRef<Own>(null);
  own.current ??= {
    heights: new Map(), rows: [], starts: startsOf([]), from: 0, to: 0, topRow: 0, top: 0, view: 0, follows: first.follows, shift: 0, was: { top: 0, height: 0, view: 0 },
    holds: null, seeks: first.follows || first.id === null ? null : { id: first.id, inRow: first.inRow }, isTouched: false, isAway: false, timer: undefined,
    resized: null, watched: new Set(), list: rows, hasMissed: false, lost: null, isLost: false,
  };
  const my = own.current;

  const now: Row[] = rows.map((row) => ({ id: row.id, height: my.heights.get(row.id) ?? row.guess }));
  const starts = startsOf(now.map(({ height }) => height));
  if (isMissed && my.follows && rows !== my.list && my.rows.length > 2) {
    my.follows = false;
    my.hasMissed = true;
  }
  const wanted = wantedPlace(my, now, starts, headOf, isWhole);
  const { from, to } = windowOf(starts, wanted, my.view);
  // While a finger or its swing moves the page, writing the place would stop it: the room above takes the difference until it rests.
  const shift = my.isTouched && !my.follows && starts[from]! + my.top + my.shift - wanted >= 0 ? my.top + my.shift - wanted : 0;

  // After every drawing, before it is painted.
  useLayoutEffect(() => {
    const it = box.current!;
    const isOther = it.clientHeight !== my.view;
    my.view = it.clientHeight;
    if (my.follows) it.scrollTop = it.scrollHeight;
    else if (Math.abs(it.scrollTop - wanted - shift) >= 0.5) it.scrollTop = wanted + shift;
    // What the person last saw stays the measure until every row is as high as it was thought to be.
    if (measure(my, it) || isOther) return draw();
    Object.assign(my, { rows: now, starts, from, to, shift, topRow: rowAt(starts, wanted + 1) });
    my.was = placeOf(it, shift);
    my.top = my.was.top;
    if (showWhole(my, it)) return draw();
    my.holds = null;
    my.list = rows;
    if (!my.isLost) my.lost = null;
    if (!my.seeks && !my.lost && toEndOf(my.was) < 1) my.follows = true;
    if (my.follows) my.hasMissed = false;
    watch(my, it, draw);
    if (isAwayNow(my) !== my.isAway) {
      my.isAway = !my.isAway;
      draw();
    }
  });

  useEffect(() => {
    const it = box.current!;
    let isDown = false;
    const rest = () => {
      my.isTouched = false;
      if (my.shift !== 0) flushSync(draw);
    };
    const restSoon = () => {
      clearTimeout(my.timer);
      if (!isDown) my.timer = setTimeout(rest, settled);
    };
    const onScroll = () => {
      const is = placeOf(it, my.shift);
      if (Math.abs(is.top - my.was.top) >= 0.5) {
        my.follows = followsAfter(my.follows, my.was, is);
        my.seeks = my.lost = null;
        my.isLost = false;
      }
      my.was = is;
      my.top = is.top;
      if (my.isTouched) restSoon();
      const next = windowOf(my.starts, my.top, my.view);
      const isOtherHead = headUnder.current(rowAt(my.starts, my.top + 1)) !== headUnder.current(my.topRow);
      if (isOtherHead || next.from !== my.from || next.to !== my.to || isAwayNow(my) !== my.isAway) flushSync(draw);
    };
    const onDown = () => {
      isDown = my.isTouched = true;
      clearTimeout(my.timer);
    };
    const onUp = () => {
      isDown = false;
      restSoon();
    };
    const hears: [string, () => void][] = [['scroll', onScroll], ['touchstart', onDown], ['touchend', onUp], ['touchcancel', onUp]];
    for (const [name, hear] of hears) it.addEventListener(name, hear, { passive: true });
    return () => {
      clearTimeout(my.timer);
      my.resized?.disconnect();
      my.resized = null;
      my.watched.clear();
      for (const [name, hear] of hears) it.removeEventListener(name, hear);
    };
  }, [my]);

  return {
    box,
    drawn: { from, to, starts, shift },
    topRow: rowAt(starts, wanted + 1),
    isAway: my.isAway,
    isLost: my.isLost,
    toEnd: useCallback(() => {
      my.follows = true;
      my.holds = my.seeks = my.lost = null;
      my.isLost = false;
      draw();
    }, [my]),
    hold: useCallback((id: string) => void (my.holds = id), [my]),
    goTo: useCallback((id: string, whole?: string) => {
      my.follows = false;
      my.lost = null;
      my.isLost = false;
      my.seeks = { id, inRow: null, ...(whole && { whole }) };
      draw();
    }, [my]),
    place: useCallback(() => {
      let at = 0;
      for (const { id, height } of my.rows) {
        if (at + height > my.top) return { follows: my.follows, id, inRow: my.top - at };
        at += height;
      }
      return { follows: my.follows, id: null, inRow: 0 };
    }, [my]),
  };
}

interface Own {
  /** As they were last measured. */
  heights: Map<string, number>;
  /** The page as it was last painted, down to `shift`. */
  rows: Row[];
  starts: Float64Array;
  from: number;
  to: number;
  topRow: number;
  top: number;
  view: number;
  follows: boolean;
  shift: number;
  was: Place;
  /** The row that was pressed: what opens under it does not move it. */
  holds: string | null;
  /** The row to go to. `inRow` null: under what stays at the top. */
  seeks: { id: string; inRow: number | null; whole?: string } | null;
  isTouched: boolean;
  isAway: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  resized: ResizeObserver | null;
  watched: Set<Element>;
  /** The list that was last painted. */
  list: unknown;
  /** Something came at the end that this person has not seen. */
  hasMissed: boolean;
  /** Where they were in rows of which none was there when it was last painted, and whether one is now. */
  lost: { rows: Row[]; top: number } | null;
  isLost: boolean;
}

/** True when the page has to go on a little for that. */
function showWhole(my: Own, it: HTMLElement): boolean {
  const what = my.seeks?.whole && it.querySelector(my.seeks.whole)?.getBoundingClientRect();
  const index = what ? my.rows.findIndex(({ id }) => id === my.seeks!.id) : -1;
  if (!what || index < 0) return false;
  const view = it.getBoundingClientRect();
  const by = Math.min(what.bottom - view.bottom, what.top - view.top, toEndOf(my.was));
  if (by < 1) return false;
  my.seeks!.inRow = my.top + by - my.starts[index]!;
  return true;
}

const toEndOf = ({ top, height, view }: Place) => height - view - top;
/** The last row is 24 high when nothing stands in it. In a view of two or three lines the button would lie over all there is to read. */
/** Whoever is away stays so a little longer: on a phone the message box folds then, which brings the end nearer by its height. */
const isAwayNow = (my: Own) => !my.follows && my.view > 120 && toEndOf(my.was) > (my.hasMissed ? 24 : my.isAway ? 160 : 240);

/** Hears when a row that stands there changes its height by itself: a picture came, the page got narrower. */
function watch(my: Own, it: HTMLElement, draw: () => void): void {
  my.resized ??= new ResizeObserver(() => {
    if (it.clientHeight !== my.view || measure(my, it)) flushSync(draw);
  });
  const there = new Set<Element>([it, ...it.querySelectorAll('[data-row]')]);
  for (const row of my.watched) if (!there.has(row)) (my.watched.delete(row), my.resized.unobserve(row));
  for (const row of there) if (!my.watched.has(row)) (my.watched.add(row), my.resized.observe(row));
}

function wantedPlace(my: Own, now: Row[], starts: Float64Array, headOf: (index: number) => number, isWhole: boolean): number {
  const all = starts[now.length]!;
  const end = Math.max(0, all - my.view);
  if (my.seeks) {
    const index = now.findIndex(({ id }) => id === my.seeks!.id);
    if (index >= 0) {
      my.follows = false;
      const head = headOf(index);
      const under = head >= 0 && head < index ? now[head]!.height : 0;
      return Math.min(end, Math.max(0, starts[index]! + (my.seeks.inRow ?? -under)));
    }
  }
  if (my.follows && my.holds === null) return end;
  const isSame = now.length === my.rows.length && now.every((row, index) => row.id === my.rows[index]!.id && row.height === my.rows[index]!.height);
  if (isSame) return my.top;
  const was = my.lost ?? my;
  const last = was.rows.length - 1;
  // The last row is always there, and says nothing about the place unless one is in it.
  const above = was.rows.slice(0, last);
  if (my.holds === null && last > 1 && isLost({ before: above, after: now, top: was.top, view: my.view }) && !isWhole) {
    my.lost ??= { rows: my.rows, top: my.top };
    my.isLost = true;
    return 0;
  }
  my.isLost = false;
  const isInLast = last > 0 && was.top >= startsOf(was.rows.map(({ height }) => height))[last]!;
  const top = placeAfter({ before: isInLast ? was.rows : above, after: now, top: was.top, view: my.view, follows: my.follows, ...(my.holds !== null && { holds: my.holds }) });
  if (my.holds !== null) my.follows = false;
  return top;
}

const placeOf = (it: HTMLElement, shift: number): Place => ({ top: it.scrollTop - shift, height: it.scrollHeight - shift, view: it.clientHeight });

/** True when a row is not as high as it was thought to be. */
function measure(my: Own, it: HTMLElement): boolean {
  let isOther = false;
  // Without a layout, as in a test, nothing has a height.
  if (it.getBoundingClientRect().height === 0) return false;
  for (const row of it.querySelectorAll<HTMLElement>('[data-row]')) {
    const { height } = row.getBoundingClientRect();
    const id = row.dataset.row!;
    if (Math.abs((my.heights.get(id) ?? -1) - height) < 0.25) continue;
    my.heights.set(id, height);
    isOther = true;
  }
  return isOther;
}
