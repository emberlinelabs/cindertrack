import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { DownloadLine, RefusedHost, ToScreen, WindowLine } from '../../protocol/browser.ts';
import { useKept } from '../frame/kept.ts';
import { useOnScreen } from '../live/on-screen.ts';
import type { LinkState } from '../shells/link.ts';
import { openScreen, type Screen } from './screen.ts';

type Told = Extract<ToScreen, { type: 'windows' }>;
export type Said = Extract<ToScreen, { type: 'said' }>;
export type Under = NonNullable<Extract<ToScreen, { type: 'under' }>['thing']>;
export type List = NonNullable<Extract<ToScreen, { type: 'chooses' }>['list']>;

export interface WindowsHere {
  /** Null until the first word came. */
  screen: Screen | null;
  state: LinkState;
  /** Null until the core has told of them. */
  windows: WindowLine[] | null;
  downloads: DownloadLine[];
  refused: RefusedHost[];
  shown: WindowLine | null;
  show(id: number): void;
  /** The last thing that happened and nobody asked for. */
  said: Said | null;
  hush(): void;
  under: Under | null;
  forgetUnder(): void;
  /** A list of the page is open. */
  list: List | null;
  closeList(): void;
}

/** What only the agent has to hear, or what stands on the page as a thing of its own. */
const isElsewhere = new Set<Said['code']>(['taken', 'given', 'allowed', 'download', 'opened']);

/** No pictures for a panel nobody sees. */
export function useRest(screen: Screen | null): void {
  const isOnScreen = useOnScreen();
  useEffect(() => {
    if (isOnScreen || !screen) return;
    screen.rest(true);
    return () => screen.rest(false);
  }, [screen, isOnScreen]);
}

/** The windows of a chat, and which one is looked at. Costs the core nothing as long as there is none. */
export function useWindows(chatId: string): WindowsHere {
  const [screen, setScreen] = useState<Screen | null>(null);
  const [state, setState] = useState<LinkState>('connecting');
  const [told, setTold] = useState<Told | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const [under, setUnder] = useState<Under | null>(null);
  const [list, setList] = useState<List | null>(null);
  const [chosen, choose] = useKept<number | null>(`browser ${chatId}`, null);
  const shown = told?.windows.find(({ id }) => id === chosen) ?? told?.windows.at(-1) ?? null;
  const known = useRef<Set<number> | null>(null);

  const hear = useEffectEvent((tell: ToScreen) => {
    if (tell.type === 'windows') {
      // What the person opened, or a page of theirs, is what they want to see. An agent's window never takes its place.
      const fresh = tell.windows.filter(({ id, by }) => by === 'person' && known.current && !known.current.has(id)).at(-1);
      if (fresh) choose(fresh.id);
      known.current = new Set(tell.windows.map(({ id }) => id));
      setTold(tell);
    } else if (tell.type === 'said') {
      const isOfAgent = tell.code === 'kept-from' && shown?.by === 'agent';
      if (!isElsewhere.has(tell.code) && !isOfAgent) setSaid(tell);
    } else if (tell.type === 'under') setUnder(tell.thing);
    else setList(tell.list);
  });
  useEffect(() => {
    const opened = openScreen(`/live/browser?chat=${encodeURIComponent(chatId)}`, { hear: (tell) => hear(tell), state: setState });
    setScreen(opened);
    return () => {
      opened.close();
      setScreen(null);
    };
  }, [chatId]);

  useRest(screen);
  const shownId = shown?.id ?? null;
  useEffect(() => {
    screen?.look(shownId);
    setUnder(null);
    setList(null);
  }, [screen, shownId]);

  return {
    screen, state, windows: told?.windows ?? null, downloads: told?.downloads ?? [], refused: told?.refused ?? [], shown, show: choose,
    said, hush: () => setSaid(null), under, forgetUnder: () => setUnder(null), list, closeList: () => setList(null),
  };
}
