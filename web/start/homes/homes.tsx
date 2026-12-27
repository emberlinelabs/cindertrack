import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode, type RefObject } from 'react';
import type { SettingValues } from '../../../protocol/services.ts';
import { late } from '../../frame/late.ts';
import { onWorn, wornNow } from '../../frame/look.ts';
import { heatOf, type GroundProps, type Heat, type Living } from './living.ts';
import './homes.css';

export type HomeId = SettingValues['startScene'];
export const homeIds: HomeId[] = ['forge', 'horizon', 'rift', 'track', 'bend', 'lagoon', 'workbench', 'none'];

type Ground = ComponentType<GroundProps>;
type Drawn = Exclude<HomeId, 'none' | 'workbench'>;
/** What lies behind each: it comes over the line only when it is chosen. It says nothing the first page has not (0), so it waits for no texts. */
const grounds: Record<Drawn, () => Promise<Ground>> = {
  forge: () => late(() => import('./forge/forge.tsx'), 0).then(({ Forge }) => Forge),
  horizon: () => late(() => import('./horizon/horizon.tsx'), 0).then(({ Horizon }) => Horizon),
  rift: () => late(() => import('./rift/rift.tsx'), 0).then(({ Rift }) => Rift),
  track: () => late(() => import('./track/track.tsx'), 0).then(({ CinderTrack }) => CinderTrack),
  bend: () => late(() => import('./track/track.tsx'), 0).then(({ EmberBend }) => EmberBend),
  lagoon: () => late(() => import('./lagoon/lagoon.tsx'), 0).then(({ Lagoon }) => Lagoon),
};
const isDrawn = (id: HomeId | undefined): id is Drawn => id !== undefined && id in grounds;
/** The first of its kind since the page was loaded opens; later ones are open already. */
const opened = new Set<HomeId>();

/** Without a hand on it for this long the page falls asleep: long enough for somebody who only looks. */
const sleepAfter = 60_000;
const handsOn = ['pointermove', 'pointerdown', 'wheel', 'keydown', 'input', 'focusin'] as const;

/** Says on the page itself what its drawing goes by: day or night, whether anybody is there, and where the box begins. */
function useSigns(host: RefObject<HTMLDivElement | null>, heat: Heat, isAwake: boolean | undefined): void {
  useLayoutEffect(() => {
    const home = host.current!;
    const ofComputer = matchMedia('(prefers-color-scheme: dark)');
    const tell = () => {
      const { look } = wornNow();
      home.toggleAttribute('data-night', look === 'night' || (look === 'computer' && ofComputer.matches));
    };
    tell();
    ofComputer.addEventListener('change', tell);
    const off = onWorn(tell);
    return () => {
      ofComputer.removeEventListener('change', tell);
      off();
    };
  }, [host]);

  useLayoutEffect(() => {
    const home = host.current!;
    if (isAwake !== undefined) return void home.toggleAttribute('data-asleep', !isAwake);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let isEmpty = false;
    const over = new AbortController();
    const { signal } = over;
    const sleep = () => home.setAttribute('data-asleep', '');
    // A dialog hides the page: it rests until the next hand, which is there when the dialog has gone.
    const wake = () => {
      clearTimeout(timer);
      if (isEmpty || document.querySelector('dialog:modal')) return sleep();
      home.removeAttribute('data-asleep');
      timer = setTimeout(sleep, sleepAfter);
    };
    // What a press opens is open a moment after it.
    for (const what of handsOn) addEventListener(what, what === 'pointerdown' || what === 'keydown' ? () => setTimeout(wake) : wake, { signal, passive: true });
    document.addEventListener('close', wake, { signal, capture: true });
    wake();
    // Only Chromium tells how full it is.
    const battery = (navigator as { getBattery?(): Promise<EventTarget & { level: number; charging: boolean }> }).getBattery?.();
    void battery?.then((found) => {
      const look = () => {
        if (signal.aborted || isEmpty === (!found.charging && found.level <= 0.2)) return;
        isEmpty = !isEmpty;
        wake();
      };
      for (const what of ['levelchange', 'chargingchange']) found.addEventListener(what, look, { signal });
      look();
    }).catch(() => {});
    return () => {
      over.abort();
      clearTimeout(timer);
    };
    // A chat that begins, ends or waits is seen, also by one who only looks.
  }, [host, heat, isAwake]);

  useLayoutEffect(() => {
    const home = host.current!;
    const place = () => {
      const box = home.querySelector('.composer');
      if (!box) return void home.style.removeProperty('--box-top');
      const area = home.getBoundingClientRect();
      home.style.setProperty('--box-top', `${Math.round((box.getBoundingClientRect().top - area.top) / (area.width / home.offsetWidth || 1))}px`);
    };
    const sizes = new ResizeObserver(place);
    const parts = new MutationObserver(() => watch());
    // The box is there once the project is known.
    const watch = () => {
      sizes.disconnect();
      for (const element of [home, ...home.querySelectorAll('.composer, .home-page, .home-page > *')]) sizes.observe(element);
      for (const element of home.querySelectorAll('.home-page, .home-box')) parts.observe(element, { childList: true });
      place();
    };
    watch();
    return () => {
      sizes.disconnect();
      parts.disconnect();
    };
  }, [host]);
}

/** A page with its picture behind it; what is said and pressed on it stands over that. `isAwake`: told from outside, for a small picture of it. */
export function Home({ of, living, isAwake, children }: { /** Not known yet: the page stands, its picture comes. */ of: HomeId | undefined; living: readonly Living[]; isAwake?: boolean; children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  const heat = heatOf(living);
  useSigns(host, heat, isAwake);
  return (
    <div className="home" data-home={of ?? 'forge'} data-heat={heat} ref={host}>
      {isDrawn(of) && <Behind key={of} of={of} living={living} heat={heat} isSmall={isAwake !== undefined} />}
      {children}
    </div>
  );
}

function Behind({ of, isSmall, ...what }: { of: Drawn; living: readonly Living[]; heat: Heat; isSmall: boolean }) {
  const [opens] = useState(() => !isSmall && !opened.has(of));
  const [Ground, setGround] = useState<Ground | null>(null);
  useEffect(() => {
    let isMeant = true;
    grounds[of]().then((ground) => {
      if (!isMeant) return;
      if (!isSmall) opened.add(of);
      setGround(() => ground);
      // Without its picture the page is whole.
    }, (reason: unknown) => console.warn(reason));
    return () => void (isMeant = false);
  }, [of, isSmall]);
  return <div className="home-ground" aria-hidden="true">{Ground && <Ground {...what} opens={opens} />}</div>;
}
