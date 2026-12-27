import { afterEach, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { askCore } from '../../panels/ask-core.ts';
import { setLanguage } from '../../words/words.ts';
import { ask } from '../ask.ts';
import { Refused } from '../connection.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  return setLanguage('en');
});
const Shape = z.object({ a: z.number() });
const failsWith = (work: Promise<unknown>) => work.then(() => null, (error: Refused) => [error instanceof Refused, error.code, error.message]);
const answered = (answer: () => Response | Promise<Response>) => vi.stubGlobal('fetch', async () => answer());

test('nobody answers, the line breaks in the middle, something else answers: never the words of the browser', async () => {
  const away = [true, 'away', 'There is no connection to CinderTrack. Try again when it is back.'];
  answered(() => Promise.reject(new TypeError('Failed to fetch')));
  expect(await failsWith(ask(Shape, '/api/a'))).toEqual(away);
  expect(await failsWith(askCore('/api/a'))).toEqual(away);
  answered(() => new Response(new ReadableStream({ start: (stream) => stream.error(new TypeError('network error')) })));
  expect(await failsWith(ask(Shape, '/api/a'))).toEqual(away);
  expect(await failsWith(askCore('/api/a'))).toEqual(away);
  answered(() => new Response('<html>', { status: 502, statusText: 'Bad Gateway' }));
  expect(await failsWith(askCore('/api/a'))).toEqual([true, 'failed', 'CinderTrack answered with 502. Try again in a moment.']);
  vi.spyOn(console, 'error').mockImplementationOnce(() => {});
  answered(() => Response.json({ a: 'x' }));
  expect(await failsWith(ask(Shape, '/api/a'))).toEqual([true, 'failed', 'This page does not understand the answer of CinderTrack. Load the page again.']);
});

test('the same in the language of the person; what was given up is no trouble', async () => {
  await setLanguage('vi');
  answered(() => Promise.reject(new TypeError('Load failed')));
  expect((await failsWith(ask(Shape, '/api/a')))![2]).toMatch(/^Không có kết nối tới CinderTrack/);
  const gone = AbortSignal.abort();
  answered(() => Promise.reject(gone.reason));
  await expect(ask(Shape, '/api/a', { signal: gone })).rejects.toBe(gone.reason);
});
