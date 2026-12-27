import { Cron } from 'croner';

import type { Begins } from '../../protocol/rounds.ts';
import { Refusal } from '../refusal.ts';

export const minute = 60_000;
export const hour = 60 * minute;
export const day = 24 * hour;
const looked = 48;

const not = (code: string, text: string) => new Refusal(400, code, text);
const wall = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)$/;
// Croner knows more signs and fields than the five of cron, and a person who types one of them may mean something else.
const value = '(?:\\d{1,2}|[A-Za-z]{3})';
const part = `(?:\\*|${value}(?:-${value})?)(?:/\\d{1,2})?`;
const five = new RegExp(`^${part}(?:,${part})*(?: ${part}(?:,${part})*){4}$`);

const digits = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' } as const;
// Kept by zone, because making one is slow.
const faces: Record<string, Intl.DateTimeFormat> = {};
/** What the clock on the wall shows then, such as `2026-12-30T09:00`. */
export const wallOf = (time: number, zone: string): string =>
  (faces[zone] ??= new Intl.DateTimeFormat('sv-SE', { timeZone: zone, ...digits })).format(time).replace(' ', 'T');
export const dayOf = (time: number, zone: string): string => wallOf(time, zone).slice(0, 10);

export function checkZone(zone: string): void {
  try {
    wallOf(0, zone);
  } catch {
    throw not('bad-zone', `There is no time zone "${zone}".`);
  }
}

/** The moment at which the clock of this zone shows this. A time that is left out in spring is an hour later, one that comes twice in autumn is the first. */
export function momentOf(at: string, zone: string): number {
  const [, ...numbers] = at.match(wall) ?? [];
  const [year, month, date, hours, minutes] = numbers.map(Number);
  const isThere = numbers.length > 0 && new Date(Date.UTC(year!, month! - 1, date, hours, minutes)).toISOString().startsWith(at);
  if (!isThere) throw not('no-date', `There is no such date: ${at}.`);
  return new Cron(`${at}:00`, { timezone: zone, paused: true }).nextRun(new Date(0))!.getTime();
}

function after(cron: string, zone: string): (time: number) => number | null {
  const real = new Cron(cron, { timezone: zone, paused: true });
  const drawn = new Cron(cron, { timezone: 'UTC', paused: true });
  return (time) => {
    const next = real.nextRun(new Date(time))?.getTime() ?? null;
    if (next === null) return null;
    // In spring Croner takes the end of the gap for a time that lies in it; the person means as long after midnight as ever.
    const meant = drawn.nextRun(new Date(`${wallOf(time, zone)}:59Z`))?.toISOString().slice(0, 16);
    const moment = meant ? momentOf(meant, zone) : next;
    return meant && wallOf(moment, zone) !== meant && moment > time ? moment : next;
  };
}

/** Refuses what can never come or comes too often. */
export function checkBegins(begins: Begins, zone: string): void {
  checkZone(zone);
  if (begins.kind === 'once') momentOf(begins.at, zone);
  if (begins.kind !== 'clock') return;
  const { cron } = begins;
  if (!five.test(cron)) throw not('bad-cron', `"${cron}" is not a time in five fields: minute, hour, day of the month, month, weekday.`);
  let next: ReturnType<typeof after>;
  try {
    next = after(cron, zone);
  } catch (error) {
    throw not('bad-cron', (error as Error).message.replace(/^CronPattern: /, ''));
  }
  let last = next(Date.now());
  if (last === null) throw not('never', `"${cron}" never comes.`);
  for (let count = 1; count < looked; count++) {
    const time = next(last);
    if (time === null) return;
    if (time - last < hour) throw not('too-often', 'There has to be an hour between two times.');
    last = time;
  }
}

/** The next `count` times after this moment; none for what no clock begins. */
export function nextTimes(begins: Begins, zone: string, time: number, count: number): number[] {
  if (begins.kind === 'once') return [momentOf(begins.at, zone)].filter((at) => at > time);
  if (begins.kind !== 'clock') return [];
  const next = after(begins.cron, zone);
  const found: number[] = [];
  for (let at = next(time); at !== null && found.length < count; at = next(at)) found.push(at);
  return found;
}

/** `due` has come, and others after it may have: the last one that has, and the first that has not. */
export function passed(cron: string, zone: string, due: number, now: number): { last: number; next: number | null } {
  const following = after(cron, zone);
  let last = due;
  // After a year away an hourly one need not go through them all: only the last week can still run.
  const lately = following(Math.max(due, now - 8 * day));
  if (lately !== null && lately <= now) last = lately;
  for (;;) {
    const next = following(last);
    if (next === null || next > now) return { last, next };
    last = next;
  }
}
