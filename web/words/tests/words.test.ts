import { beforeEach, expect, test, vi } from 'vitest';
import { Refused } from '../../live/connection.ts';
import { ago, askedByBrowser, duration, facts, languageNow, list, moment, number, said, setLanguage, share, t, took } from '../words.ts';

beforeEach(() => setLanguage('en'));

test('words come in the person’s language, with its plural and its numbers', async () => {
  expect(t('goal.waitingInChat', { count: 1 })).toBe('1 goal waits for you');
  expect(t('goal.testsPassed', { count: 12558 })).toBe('12,558 tests passed');
  await setLanguage('vi-VN');
  expect(document.documentElement.lang).toBe('vi-VN');
  expect(t('goal.testsPassed', { count: 12558 })).toBe('12.558 test đạt');
  expect(t('chat.message', { agent: '{count} $& Claude' })).toBe('Nhắn cho {count} $& Claude…');
});

test('a language without a file is English in all, dates and numbers too', async () => {
  for (const tag of ['sv-SE', 'nl', 'no such tag']) {
    await setLanguage(tag);
    expect([languageNow(), t('goal.testsPassed', { count: 12558 }), ago(0, 3 * 60_000)], tag).toEqual(['en', '12,558 tests passed', '3 minutes ago']);
  }
});

test('the browser’s own list decides, the first of ours in it, with its region', () => {
  const asks = vi.spyOn(navigator, 'languages', 'get');
  asks.mockReturnValue(['nl', 'en-GB', 'vi']);
  expect(askedByBrowser()).toBe('en-GB');
  asks.mockReturnValue(['nl']);
  expect(askedByBrowser()).toBe('en');
  asks.mockRestore();
});

test('what the core says in English is read in the language of the person, also in a refusal', async () => {
  const reason = { code: 'busy', text: 'The agent is at work. Stop it first.' };
  expect(new Refused(reason).message).toBe(reason.text);
  await setLanguage('vi');
  expect(new Refused(reason).message).toBe('Agent đang làm việc. Hãy dừng nó trước.');
  expect(said('fatal: not a git repository')).toBe('fatal: not a git repository');
  const at = new Date(new Date().setHours(16, 5, 0, 0)).toISOString();
  expect(said(`the limit of its plan is reached until ${at}. It is not done`)).toBe('đã hết hạn mức của gói đến 16:05, nên chưa làm xong');
});

test('names become a list as the language writes it, facts stand beside each other', async () => {
  expect([list(['a', 'b', 'c']), facts('a', null, false, 'b')]).toEqual(['a, b, and c', 'a, b']);
  await setLanguage('vi');
  expect(list(['a', 'b', 'c'])).toBe('a, b và c');
});

test('the language asked for last wins, however long its file takes', async () => {
  const slow = setLanguage('vi');
  await setLanguage('en');
  await slow;
  expect(t('goal.one')).toBe('Goal');
});

const plain = (text: string) => text.replaceAll(/\s/g, ' ');

test('shares, durations and times', async () => {
  const minute = 60_000;
  expect([share(0.012), share(0.2), number(16.44)].map(plain)).toEqual(['1.2%', '20%', '16.4']);
  expect([16.4, 4000, 4 * minute, 125 * minute, 50 * 60 * minute].map(duration).map(plain)).toEqual(['16.4 ms', '4 sec', '4 min', '2 hr 5 min', '2 days 2 hr']);
  expect(plain(took(89 * minute + 20_000))).toBe('89 min');
  expect(plain(took(2 * minute))).toBe('2 min');
  expect(plain(took(534))).toBe('under 1 sec');
  await setLanguage('vi');
  expect([share(0.012), duration(16.4), duration(4 * minute), took(89 * minute), took(42_400)].map(plain)).toEqual(['1,2%', '16,4 ms', '4 phút', '89 phút', '42 giây']);
  expect([ago(0, 26 * 60 * minute), ago(0, 3 * minute), ago(0, 0)].map(plain)).toEqual(['hôm qua', '3 phút trước', 'bây giờ']);
  // Never "60 seconds", and never less than nothing.
  expect([59_999, 3_599_999, -5].map(duration).map(plain)).toEqual(['59 giây', '59 phút', '0 ms']);

  const now = new Date(2026, 11, 24, 20).getTime();
  expect(moment(new Date(2026, 11, 24, 18, 25).getTime(), now)).toBe('18:25');
  expect(moment(new Date(2026, 11, 23, 18, 25).getTime(), now)).toContain('23 thg 12');
  expect(moment(new Date(2025, 11, 24, 18, 25).getTime(), now)).toContain('2025');
});

test('the texts come in parts: those of the first page at once, the others when they are wanted, also after another language was chosen', async () => {
  vi.resetModules();
  const words = await import('../words.ts');
  await words.setLanguage('vi');
  expect([words.t('goal.one'), words.t('settings.credits.name')]).toEqual(['Việc', 'settings.credits.name']);
  await words.wantWords(1);
  expect(words.t('settings.credits.name')).toBe('settings.credits.name');
  await Promise.all([words.wantWords(2), words.setLanguage('en'), words.wantWords(2)]);
  const english = words.t('settings.credits.name');
  await words.setLanguage('vi');
  expect([english, words.t('settings.credits.name')]).not.toContain('settings.credits.name');
  expect(words.said('The agent is at work. Stop it first.')).toBe('Agent đang làm việc. Hãy dừng nó trước.');
});
