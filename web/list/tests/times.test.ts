import { afterEach, expect, test } from 'vitest';
import { chatLine } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { ago, clockOf, endsSoon, goneFor, wakings, warmFor, warmthOf } from '../times.ts';

const minute = 60_000;
/** A Thursday, three in the afternoon. */
const now = new Date(2026, 11, 24, 15, 0).getTime();
const plain = (text: string) => text.replaceAll('\u00a0', ' ');

afterEach(() => setLanguage('en'));

test('an age is one step long, and a day has its name', async () => {
  expect(ago(now - 20_000, now)).toBe('just now');
  expect(plain(ago(now - 185 * minute, now))).toBe('3 hr');
  // Two hours after midnight, "yesterday" is not "3 hours".
  expect(ago(new Date(2026, 11, 23, 23, 0).getTime(), now)).toBe('yesterday');
  expect(ago(new Date(2026, 11, 21, 9, 0).getTime(), now)).toBe('Mon');
  expect(ago(new Date(2026, 11, 20, 9, 0).getTime(), now)).toBe('Sun');
  expect(ago(new Date(2026, 7, 12).getTime(), now)).toContain('12');
  expect(ago(new Date(2024, 7, 12).getTime(), now)).toContain('2024');
  expect(plain(goneFor(41_900))).toBe('41 sec');
  expect(plain(goneFor(-5))).toBe('1 sec');
  // Vietnamese writes the name of a day small within a line, but not the short form of Sunday.
  await setLanguage('vi');
  expect(ago(new Date(2026, 11, 21, 9, 0).getTime(), now)).toMatch(/^th.* 2$/);
  expect(ago(new Date(2026, 11, 20, 9, 0).getTime(), now)).toBe('CN');
});

test('what is left is rounded up and never nothing', () => {
  const chat = (left: number, changedAt = now) => chatLine('a', { warmUntil: now + left, changedAt });
  expect(plain(warmFor(chat(51.2 * minute), now))).toBe('52 min');
  expect(plain(warmFor(chat(1000), now))).toBe('1 min');
  expect(plain(warmFor(chat(60 * minute + 3000), now)), 'the same in the list and in the message box').toBe('1 hr');
  expect(plain(warmFor(chat(64.5 * minute), now))).toBe('1 hr 5 min');
});

test('the cord: an hour or 5 minutes, never more than whole, still while the chat waits', () => {
  expect(warmthOf(chatLine('a', { warmUntil: now + 30 * minute, changedAt: now - 30 * minute }), now)).toBe(0.5);
  expect(warmthOf(chatLine('a', { warmUntil: now + 2.5 * minute, changedAt: now - 2.5 * minute }), now)).toBe(0.5);
  expect(warmthOf(chatLine('a', { warmUntil: now + 90 * minute, changedAt: now }), now)).toBe(1);
  expect(warmthOf(chatLine('a'), now)).toBe(0);
  const waits = chatLine('a', { state: 'asking', since: now - 6 * minute, warmUntil: now + 24 * minute, changedAt: now - 36 * minute });
  expect(warmthOf(waits, now)).toBe(0.5);
  expect(warmthOf(waits, now + 10 * minute)).toBe(0.5);
});

test('the last minutes are loud: ten of an hour, a third of five', () => {
  expect([9, 11].map((left) => endsSoon(chatLine('a', { warmUntil: now + left * minute, changedAt: now - 60 * minute + left * minute }), now))).toEqual([true, false]);
  expect([1, 2].map((left) => endsSoon(chatLine('a', { warmUntil: now + left * minute, changedAt: now - 5 * minute + left * minute }), now))).toEqual([true, false]);
});

test('when to wake: the next three turns of the day from any hour on, and a week on', () => {
  const from = (...at: [number, number]) => wakings(new Date(2026, 11, 24, ...at).getTime()).map((one) => [one.name, new Date(one.at).getDate(), new Date(one.at).getHours()]);
  const week = ['week', 31, 8];
  expect(from(2, 0)).toEqual([['morning', 24, 8], ['noon', 24, 13], ['evening', 24, 20], week]);
  expect(from(15, 0)).toEqual([['evening', 24, 20], ['morning', 25, 8], ['noon', 25, 13], week]);
  // What begins this minute is no time to sleep.
  expect(from(20, 0)).toEqual([['morning', 25, 8], ['noon', 25, 13], ['evening', 25, 20], week]);
  expect(clockOf(wakings(now)[0]!.at, now)).toMatch(/^08:00\sPM$/);
});

test('a chat with a warm cache can sleep until shortly before it cools, if that is a while yet', () => {
  expect(wakings(now, now + 45 * minute)[0]).toEqual({ name: 'warm', at: now + 35 * minute });
  for (const warmUntil of [null, now - minute, now + 5 * minute, now + 19 * minute]) expect(wakings(now, warmUntil).map(({ name }) => name)).not.toContain('warm');
  // In the order of the clock: here the evening comes first.
  const late = new Date(2026, 11, 24, 19, 50).getTime();
  expect(wakings(late, late + 60 * minute).slice(0, 2).map(({ name }) => name)).toEqual(['evening', 'warm']);
});
