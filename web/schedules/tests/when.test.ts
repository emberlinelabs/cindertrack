import { beforeEach, expect, test } from 'vitest';
import { setLanguage } from '../../words/words.ts';
import { againOf, cronOf, momentWords, whenWords, zoneHere } from '../when.ts';

beforeEach(() => setLanguage('en'));
const says = (cron: string) => whenWords({ kind: 'clock', cron }, zoneHere());

test('what a person chooses and what cron says are the same, there and back', () => {
  for (const cron of ['0 * * * *', '0 */6 * * *', '30 7 * * *', '0 9 * * 1-5', '5 18 * * 0', '0 9 1 * *', '15 */6 * * *', '0 */5 * * *', '0 9,17 * * *']) expect(cronOf(againOf(cron))).toBe(cron);
  expect(againOf('0 9 * * 7')).toEqual({ how: 'weekly', time: '09:00', day: 0 });
});

test('when it runs, in words', () => {
  expect(says('0 * * * *')).toBe('Every hour');
  expect(says('0 */6 * * *')).toBe('Every 6 hours');
  expect(says('0 7 * * *')).toBe('Every day 07:00 AM');
  expect(says('30 9 * * 1-5')).toBe('Monday to Friday 09:30 AM');
  expect(says('0 9 * * 1')).toMatch(/^Every Monday 09:00 AM$/);
  expect(says('0 9 1 * *')).toBe('By cron 0 9 1 * *');
  expect(says('0 9 1 * 1'), 'cron takes either').toContain('on the day of the month or the weekday, either is enough');
  expect(whenWords({ kind: 'clock', cron: '0 7 * * *' }, 'Pacific/Kiritimati')).toBe('Every day 07:00 AM, Pacific/Kiritimati time');
  expect(whenWords({ kind: 'github', what: 'checks' }, 'Pacific/Kiritimati')).toBe('When a check of a pull request fails');
});

test('every time is written as the language writes it, also the one that comes again', async () => {
  const at = new Date('2026-12-25T18:05').getTime();
  const all = () => [says('5 18 * * *'), says('5 18 * * 1'), whenWords({ kind: 'once', at: '2026-12-25T18:05' }, zoneHere()), momentWords(at, at), momentWords(at, at + 5 * 86_400_000)];
  for (const [language, time] of [['en', /06:05\sPM/], ['en-GB', /18:05/], ['vi', /18:05/], ['de', /18:05/]] as const) {
    await setLanguage(language);
    for (const words of all()) expect(words, language).toMatch(time);
  }
});

test('the next time is told from today', () => {
  const now = new Date('2026-12-24T14:00').getTime();
  const at = (text: string) => momentWords(new Date(text).getTime(), now);
  expect([at('2026-12-24T19:00'), at('2026-12-25T07:00'), at('2026-12-23T07:00')]).toEqual(['today 07:00 PM', 'tomorrow 07:00 AM', 'yesterday 07:00 AM']);
  expect(at('2026-12-28T09:00')).toMatch(/09:00/);
});
