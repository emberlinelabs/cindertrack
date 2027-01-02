import { t } from '../words/words.ts';

/** `month` and `quarter`: 30 and 90 days, up to today. */
export interface Wish { unit: 'day' | 'week' | 'month' | 'quarter' | 'all'; /** How many of them ago. */ back: number; /** In their place: exactly these. */ days?: Period }
export interface Period { from: string; to: string }

const week = 7 * 24 * 3_600_000;
const two = (part: number) => String(part).padStart(2, '0');
const textOf = (date: Date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
/** At noon, so that no change of the clock makes another day of it. */
export const dateOf = (day: string): Date => new Date(`${day}T12:00`);
export const daysAfter = (day: string, days: number) => {
  const date = dateOf(day);
  date.setDate(date.getDate() + days);
  return textOf(date);
};

/** The days to ask for. `resetsAt`: when the plan's week ends, so that a week here is the same as the provider's; without it the last seven days. */
export function periodOf({ unit, back, days: own }: Wish, now: number, resetsAt: number | null): Period {
  if (own) return own;
  const today = textOf(new Date(now));
  if (unit === 'day') return { from: daysAfter(today, -back), to: daysAfter(today, -back) };
  // Before that there was no agent to use anything.
  if (unit === 'all') return { from: '2024-01-01', to: today };
  if (unit !== 'week') {
    const days = unit === 'month' ? 30 : 90;
    return { from: daysAfter(today, 1 - days * (back + 1)), to: daysAfter(today, -days * back) };
  }
  let first = daysAfter(today, -6);
  if (resetsAt !== null) {
    const ends = resetsAt > now ? resetsAt : resetsAt + Math.ceil((now + 1 - resetsAt) / week) * week;
    first = daysAfter(textOf(new Date(ends)), -7);
  }
  const from = daysAfter(first, -7 * back);
  const to = daysAfter(from, 6);
  return { from, to: back === 0 && today > to ? today : to };
}

/** The last day of a whole week that begins with it. */
export const lastOf = ({ from }: Period): string => daysAfter(from, 6);

/** Every day of it that has begun, newest last. */
export function daysOf({ from, to }: Period, now: number): string[] {
  const last = [to, textOf(new Date(now))].sort()[0]!;
  const days: string[] = [];
  for (let day = from; day <= last; day = daysAfter(day, 1)) days.push(day);
  return days;
}

const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(document.documentElement.lang || 'en', options);

export function nameOf({ unit, back, days }: Wish, { from, to }: Period): string {
  if (days) return from === to ? nameOfDay(from) : format({ day: 'numeric', month: 'numeric', ...(from.slice(0, 4) !== to.slice(0, 4) && { year: '2-digit' }) }).formatRange(dateOf(from), dateOf(to));
  if (unit === 'all') return t('stats.ever');
  if (back === 0) return t(({ day: 'stats.today', week: 'stats.thisWeek', month: 'stats.lastMonth', quarter: 'stats.lastQuarter' } as const)[unit]);
  if (back === 1 && unit === 'day') return t('stats.yesterday');
  if (back === 1 && unit === 'week') return t('stats.lastWeek');
  if (unit === 'day') return nameOfDay(from);
  return format({ day: 'numeric', month: 'numeric' }).formatRange(dateOf(from), dateOf(to));
}

/** With its year, where that is another one than now. */
export const nameOfDay = (day: string): string => format({ weekday: 'short', day: 'numeric', month: 'numeric', ...(day.slice(0, 4) !== String(new Date().getFullYear()) && { year: 'numeric' }) }).format(dateOf(day));
/** Under an axis, where there is little room. */
export const shortDay = (day: string): string => format({ day: 'numeric', month: 'short' }).format(dateOf(day));
/** How many days ago it was. */
export const agoOf = (day: string, now: number): number => Math.round((dateOf(textOf(new Date(now))).getTime() - dateOf(day).getTime()) / (week / 7));
