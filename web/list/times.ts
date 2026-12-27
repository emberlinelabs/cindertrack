import type { ChatLine } from '../../protocol/wire.ts';
import { dated, duration, languageNow, t, yesterday } from '../words/words.ts';

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);
const daysBetween = (from: number, to: number) => Math.round((midnight(to) - midnight(from)) / day);

/** One step only, "3 hr": a list is read at a glance. */
export const goneFor = (milliseconds: number) => {
  const gone = Math.max(0, milliseconds);
  const step = gone >= day ? day : gone >= hour ? hour : gone >= minute ? minute : 1000;
  return duration(Math.max(1, Math.floor(gone / step)) * step);
};

/** When something last happened: "3 hr", "yesterday", "Mon", "Aug 12". */
export function ago(at: number, now: number): string {
  if (now - at < minute) return t('list.justNow');
  const days = daysBetween(at, now);
  if (days <= 0) return goneFor(now - at);
  if (days === 1) return yesterday();
  if (days < 7) {
    const name = dated(at, { weekday: 'short' });
    // Alone, some languages get a capital from the browser that they do not write; English and German do, and "CN" is a short form.
    return /^(en|de)/.test(languageNow()) || /^\p{Lu}+$/u.test(name) ? name : name.toLocaleLowerCase(languageNow());
  }
  const isThisYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return dated(at, { day: 'numeric', month: 'short', ...(!isThisYear && { year: 'numeric' }) });
}

/** A moment before or after now: "07:00 PM", "Mon 09:00 AM", "Aug 12, 09:00 AM". */
export function clockOf(at: number, now: number): string {
  const days = Math.abs(daysBetween(now, at));
  const which: Intl.DateTimeFormatOptions = days === 0 ? {} : days < 7 ? { weekday: 'short' } : { day: 'numeric', month: 'short' };
  return dated(at, { hour: '2-digit', minute: '2-digit', ...which });
}

const short = 5 * minute;
/** The core tells the end only. A cache lives 5 minutes or an hour, and it was last fed about when the chat last changed. */
const lifeOf = ({ warmUntil, changedAt }: ChatLine, at: number) => (warmUntil! - Math.min(at, changedAt) <= short + 5000 ? short : hour);

/** How much of the prompt cache is left, from 0 to 1. A chat that waits for a person holds still. */
export function warmthOf(chat: ChatLine, now: number): number {
  const at = chat.state === 'asking' && chat.since !== null ? chat.since : now;
  return chat.warmUntil === null ? 0 : Math.min(1, Math.max(0, (chat.warmUntil - at) / lifeOf(chat, at)));
}

/** Rounded up, so that it never says nothing is left while something is; but the seconds an answer takes to get here do not make an hour more than one. */
export const warmFor = (chat: Pick<ChatLine, 'warmUntil'>, now: number) => duration(Math.max(1, Math.ceil((chat.warmUntil! - now) / minute - 0.1)) * minute);
/** The last 10 minutes of an hour, the last third of 5 minutes. */
export const endsSoon = (chat: ChatLine, now: number) => chat.warmUntil! - now <= (lifeOf(chat, now) === hour ? 10 * minute : short / 3);

/** Where a day turns: one begins, comes back from lunch, sits down again when the house is quiet. */
const turns = { morning: 8, noon: 13, evening: 20 } as const;

/**
 * Moments to put a thing off to, the soonest first: the next three turns of the day, whatever the hour, and the same day a week on for what waits for others.
 * Of a chat whose cache lives for an hour also the last minutes in which it is still cheap to go on.
 */
export function wakings(now: number, warmUntil: number | null = null): { name: 'warm' | keyof typeof turns | 'week'; at: number }[] {
  const on = (days: number, atHour: number) => {
    const date = new Date(now);
    date.setDate(date.getDate() + days);
    return date.setHours(atHour, 0, 0, 0);
  };
  // Time to read it once more, and to write.
  const warm = (warmUntil ?? 0) - 10 * minute;
  const ofDay = (Object.keys(turns) as (keyof typeof turns)[]).map((name) => ({ name, at: on(on(0, turns[name]) > now ? 0 : 1, turns[name]) }));
  return [...(warm - now >= 10 * minute ? [{ name: 'warm' as const, at: warm }] : []), ...ofDay, { name: 'week' as const, at: on(7, turns.morning) }].sort((a, b) => a.at - b.at);
}
