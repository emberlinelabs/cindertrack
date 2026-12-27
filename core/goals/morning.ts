import type { Clock } from '../chats/clock.ts';
import type { Word } from '../push/bell.ts';
import type { Store } from '../store/open.ts';
import type { Say } from '../words/words.ts';

/** Until then it is still the night before: who works late is not up early. */
const nightEnds = 4 * 60;
/** Until a person was seen here on some day. */
const usual = 8 * 60;

/** Minutes since midnight, and the day it belongs to, where this computer is. */
function dayOf(at: number): { day: string; minute: number } {
  const time = new Date(at);
  const minute = time.getHours() * 60 + time.getMinutes();
  return { day: new Date(at - nightEnds * 60_000).toDateString(), minute };
}

/** The next moment at which the clock on the wall shows this minute of the day. */
export function nextAt(minute: number, now: number): number {
  const time = new Date(now);
  time.setHours(0, minute, 0, 0);
  if (time.getTime() <= now) time.setDate(time.getDate() + 1);
  return time.getTime();
}

/** Once a day, at the hour at which the person is mostly first here, one ring says how many goals have landed without them and were not seen yet. */
export function morningOn({ store, clock, language }: { store: Store; clock: Clock; language(): Say }) {
  let ring: ((word: Word) => void) | null = null;
  let callOff = () => {};
  const firsts = () => (store.settings.get('all', 'first-there') ?? []) as { day: string; minute: number }[];
  const unseen = () => store.settings.ofName('landedAlone').length;

  function hour(): number {
    const all = firsts().map(({ minute }) => minute).sort((a, b) => a - b);
    return all[all.length >> 1] ?? usual;
  }

  function look(): void {
    callOff();
    if (unseen() > 0) callOff = clock.at(nextAt(hour(), clock.now()), tell);
  }

  function tell(): void {
    const { day: today } = dayOf(clock.now());
    const count = unseen();
    // Which rings a person wants stands with the rings: these are ready goals, only further on.
    const { ready = true } = (store.settings.get('all', 'rings-for') ?? {}) as { ready?: boolean };
    if (count > 0 && ready && store.settings.get('all', 'morning-rang') !== today) {
      store.settings.set('all', 'morning-rang', today);
      ring?.({ tag: 'landed', title: 'CinderTrack', body: language()('ring.landed', { count }), chatId: null });
    }
    // Those that nobody looks at are told once: only a new one brings the next ring.
  }

  return {
    /** Another one has landed. */
    landed: look,
    /** The person does something: the first time of a day is when they are there. */
    isThere(): void {
      try {
        const now = dayOf(clock.now());
        const all = firsts();
        if (all.at(-1)?.day !== now.day) store.settings.set('all', 'first-there', [...all, now].slice(-7));
      } catch (error) {
        // Nothing a person does may fail by this.
        console.error('When the person is here could not be noted:', error);
      }
    },
    /** From now on somebody can be rung. */
    toPerson(way: (word: Word) => void): void {
      ring = way;
      look();
    },
    close: () => callOff(),
  };
}
