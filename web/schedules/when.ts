import type { Begins } from '../../protocol/rounds.ts';
import { clockOf } from '../list/times.ts';
import { dated, t } from '../words/words.ts';

/** How it comes again, as a person chooses it. What fits none of the first four stays in the words of cron. */
export type Again = { how: 'hours'; every: number } | { how: 'daily' | 'weekdays'; time: string } | { how: 'weekly'; time: string; day: number } | { how: 'own'; cron: string };

/** Only those that come at the same hours every day. */
export const steps = [1, 2, 3, 4, 6, 8, 12];
const two = (part: string | number) => String(part).padStart(2, '0');

export function againOf(cron: string): Again {
  const own: Again = { how: 'own', cron };
  const [minute = '', hour = '', date, month, day = ''] = cron.trim().split(/\s+/);
  if (date !== '*' || month !== '*') return own;
  const every = hour === '*' ? 1 : Number(/^\*\/(\d+)$/.exec(hour)?.[1]);
  if (minute === '0' && day === '*' && steps.includes(every)) return { how: 'hours', every };
  if (!/^\d+$/.test(minute) || !/^\d+$/.test(hour)) return own;
  const time = `${two(hour)}:${two(minute)}`;
  if (day === '*') return { how: 'daily', time };
  if (day === '1-5') return { how: 'weekdays', time };
  return /^[0-7]$/.test(day) ? { how: 'weekly', time, day: Number(day) % 7 } : own;
}

export function cronOf(again: Again): string {
  if (again.how === 'own') return again.cron;
  if (again.how === 'hours') return `0 ${again.every === 1 ? '*' : `*/${again.every}`} * * *`;
  const [hour, minute] = again.time.split(':').map(Number);
  return `${minute} ${hour} * * ${again.how === 'weekly' ? again.day : again.how === 'daily' ? '*' : '1-5'}`;
}

const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;
const language = () => document.documentElement.lang || 'en';
/** 0 is Sunday, as in cron. */
export const nameOfWeekday = (day: number): string => new Intl.DateTimeFormat(language(), { weekday: 'long' }).format(new Date(2026, 1, 1 + day, 12));
export const zoneHere = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** When it begins, in words: "Every day 07:00 AM". The clock is that of the zone it was made in, and that is said where it is not the one here. */
export function whenWords(begins: Begins, zone: string): string {
  const words = beginsWords(begins);
  return zone === zoneHere() || begins.kind === 'hand' || begins.kind === 'call' || begins.kind === 'github' ? words : t('schedule.inZone', { when: words, zone: zone.replaceAll('_', ' ') });
}

/** All times here are written like those in the list (`clockOf`): by 12 or by 24 hours, as the language has it. */
const clock = { hour: '2-digit', minute: '2-digit' } as const;
/** "07:00" of a schedule, which is no moment: it comes again. */
function timeWords(time: string): string {
  const [hour = 0, minute = 0] = time.split(':').map(Number);
  return dated(Date.UTC(2026, 0, 1, hour, minute), { ...clock, timeZone: 'UTC' });
}

function beginsWords(begins: Begins): string {
  switch (begins.kind) {
    case 'hand': return t('schedule.when.hand');
    case 'call': return t('schedule.when.call');
    case 'github': return t(`schedule.when.${begins.what}`);
    case 'once': return t('schedule.when.once', { time: dated(new Date(begins.at), { day: 'numeric', month: 'short', year: 'numeric', ...clock }) });
    case 'clock': {
      const again = againOf(begins.cron);
      switch (again.how) {
        case 'hours': return again.every === 1 ? t('schedule.when.hourly') : t('schedule.when.hours', { count: again.every });
        case 'weekly': return t(`schedule.when.weekly.${days[again.day]!}`, { time: timeWords(again.time) });
        case 'own': {
          const [, , date = '*', , day = '*'] = again.cron.trim().split(/\s+/);
          return t(date !== '*' && day !== '*' ? 'schedule.when.ownEither' : 'schedule.when.own', { cron: again.cron });
        }
        default: return t(`schedule.when.${again.how}`, { time: timeWords(again.time) });
      }
    }
  }
}

/** A moment on the clock here: "today 07:00 PM", "tomorrow 07:00 AM", "Mon 09:00 AM". */
export function momentWords(at: number, now: number): string {
  const days = Math.round((new Date(at).setHours(12, 0, 0, 0) - new Date(now).setHours(12, 0, 0, 0)) / 86_400_000);
  if (Math.abs(days) > 1) return clockOf(at, now);
  const time = dated(at, clock);
  return t(days === 0 ? 'schedule.today' : days === 1 ? 'schedule.tomorrow' : 'schedule.yesterday', { time });
}
