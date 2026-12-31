import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { SettingsSchema, type SettingValues } from '../../protocol/services.ts';
import { late } from '../frame/late.ts';
import { onWorn, wornNow } from '../frame/look.ts';
import { useAnswer } from '../live/answers.ts';
import { useOnScreen } from '../live/on-screen.ts';
import type { Figure } from './figures.ts';
import type { Play } from './play.ts';
import type { Room } from './stage.ts';
import './drawn.css';

export type DrawingId = SettingValues['agentsDrawn'];
type Style = Exclude<DrawingId, 'none'>;
export const useDrawing = (): DrawingId => useAnswer(SettingsSchema, '/api/settings').value?.values.agentsDrawn ?? 'none';

/** The same object as long as it says the same: the lists change with every word of an agent. */
export function useSame<T>(value: T): T {
  const last = useRef(value);
  if (last.current !== value && JSON.stringify(last.current) !== JSON.stringify(value)) last.current = value;
  return last.current;
}

/** With more than these the lines say it better, and each costs a drawing. */
export const mostDrawn = 12;
const wide: Record<Style, { flow: [number, number]; tray: [number, number] }> = {
  coal: { flow: [116, 232], tray: [92, 150] }, line: { flow: [128, 300], tray: [104, 190] }, board: { flow: [128, 312], tray: [104, 196] }, score: { flow: [132, 312], tray: [108, 210] },
};
/** From this width of the list on there is room for the large one, and in Flow for its table beside that (`flow.css`). */
const roomyIn = (isTray: boolean) => (isTray ? 640 : 760);
/** How wide it is beside a list of this width. */
export const widthOf = (id: Style, isTray: boolean, list: number): number => wide[id][isTray ? 'tray' : 'flow'][list < roomyIn(isTray) ? 0 : 1];

const makers = {
  coal: () => late(() => import('./coal.ts'), 0).then(({ createCoal }) => createCoal),
  line: () => late(() => import('./line.ts'), 0).then(({ createLine }) => createLine),
  board: () => late(() => import('./board.ts')).then(({ createBoard }) => createBoard),
  score: () => late(() => import('./score.ts'), 0).then(({ createScore }) => createScore),
};
const night = matchMedia('(prefers-color-scheme: dark)');
const isNight = () => { const { look } = wornNow(); return look === 'night' || (look === 'computer' && night.matches); };
/** Day or night, and the palette: what is painted has to be painted anew. */
function useWorn(): string {
  const read = () => `${isNight() ? 'night' : 'day'} ${wornNow().palette}`;
  const [worn, setWorn] = useState(read);
  useEffect(() => {
    const look = () => setWorn(read());
    night.addEventListener('change', look);
    const off = onWorn(look);
    return () => { night.removeEventListener('change', look); off(); };
  }, []);
  return worn;
}

interface Given {
  id: Style;
  leader: { agent: string; name: string };
  figures: Figure[];
  /** Where the lines are now. Null: there is nothing to stand beside yet. */
  measure(host: HTMLElement): { room: Room; heights: ReadonlyMap<string, number> } | null;
  /** What it stands beside: whenever that has another size it is measured again. */
  beside: RefObject<HTMLElement | null>;
}
/** The picture alone. It hears what is and shows what happens (`play.ts`); the drawing itself is made by hand, outside React, and comes when it is worn. */
export function Picture({ id, leader, figures, measure, beside }: Given) {
  const host = useRef<HTMLDivElement>(null);
  const play = useRef<Play | null>(null);
  const isOnScreen = useOnScreen();
  const worn = useWorn();
  const now = useRef({ figures, measure, isOnScreen });
  now.current = { figures, measure, isOnScreen };
  const update = () => {
    // Also before there is anything to draw with: the lines leave the room for it from the beginning.
    const at = host.current && now.current.measure(host.current);
    try {
      if (at) play.current?.update(now.current.figures, at.room, at.heights);
    } catch {
      // A browser that has no canvas left, as a phone may: the lines say all of it, and no picture is worth the page.
      play.current?.close();
      play.current = null;
      host.current!.replaceChildren();
    }
  };

  useEffect(() => {
    const it = host.current!;
    let isGone = false;
    let isInView = true;
    const view = new IntersectionObserver(([entry]) => { isInView = entry?.isIntersecting ?? true; });
    view.observe(it);
    void Promise.all([makers[id](), late(() => import('./stage.ts'), 0), late(() => import('./play.ts'), 0)]).then(([make, { createStage }, { createPlay }]) => {
      if (isGone) return;
      it.replaceChildren();
      const isRtl = getComputedStyle(document.documentElement).direction === 'rtl';
      it.toggleAttribute('data-turned', isRtl);
      play.current = createPlay(make(createStage({ host: it, leader, isNight: isNight(), isRtl }, () => !isGone && isInView && now.current.isOnScreen)));
      update();
      // Without it the lines still say all; the next chat that opens asks for it again.
    }).catch(() => {});
    return () => {
      isGone = true;
      view.disconnect();
      play.current?.close();
      play.current = null;
    };
    // The name of the chat may change while it works; its board is painted anew then.
  }, [id, worn, leader.agent, leader.name]);

  const watch = useRef<(() => void) | null>(null);
  useLayoutEffect(() => { update(); watch.current?.(); }, [figures]);
  useEffect(() => {
    const sizes = new ResizeObserver(update);
    const watched = new WeakSet<Element>();
    // The lines too: one that opens in a list that scrolls moves the others, and the list stays as high as it was.
    watch.current = () => {
      for (const it of beside.current ? [beside.current, ...beside.current.querySelectorAll('[data-figure]')] : []) if (!watched.has(it)) { watched.add(it); sizes.observe(it); }
    };
    watch.current();
    return () => { sizes.disconnect(); watch.current = null; };
  }, [beside]);
  return <div ref={host} className="drawn-crew" data-drawing={id} aria-hidden="true" />;
}

/**
 * The agent of a chat and those that work for it, beside the list that tells of them: each at the height of its line, which has `data-figure`.
 * It stands in the box of the list, which leaves `--drawn` free for it.
 */
export function Drawn({ list, isTray, ...given }: Omit<Given, 'measure' | 'beside'> & { list: RefObject<HTMLElement | null>; isTray: boolean }) {
  const measure = (host: HTMLElement) => {
    const box = list.current;
    if (!box) return null;
    const wide = widthOf(given.id, isTray, box.clientWidth);
    box.style.setProperty('--drawn', `${wide}px`);
    const from = host.parentElement!.getBoundingClientRect().top - host.parentElement!.scrollTop;
    const lines = [...box.querySelectorAll<HTMLElement>('[data-figure]')].map((line) => { const { top, height } = line.getBoundingClientRect(); return { key: line.dataset.figure!, top: top - from, high: height }; }).filter(({ high }) => high > 0);
    if (lines.length === 0) return null;
    const heights = new Map(lines.map(({ key, top, high }) => [key, Math.round(top + high / 2)]));
    const ys = [...heights.values()], last = lines.at(-1)!;
    const high = last.top + last.high;
    Object.assign(host.style, { width: `${wide}px`, height: `${high}px` });
    return { heights, room: { wide, high, top: lines[0]!.top, middle: (ys[0]! + ys.at(-1)!) / 2, step: ys.length > 1 ? Math.min(...ys.slice(1).map((y, at) => y - ys[at]!)) : Math.min(lines[0]!.high, 80), isSmall: box.clientWidth < roomyIn(isTray), isTray } };
  };
  return <Picture {...given} measure={measure} beside={list} />;
}
