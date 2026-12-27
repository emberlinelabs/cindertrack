import { expect, test, vi } from 'vitest';
import { LostForGood, lostFile, untilThere } from '../until-there.ts';

test('what the line lost is asked for until it is there, and whoever knows of a newer page hears of it', async () => {
  vi.useFakeTimers();
  try {
    const heard = vi.fn();
    addEventListener(lostFile, heard);
    const lost = ['Failed to fetch dynamically imported module: /a.js', 'Importing a module script failed.', 'Unable to preload CSS for /a.css'].map((text) => new TypeError(text));
    const load = vi.fn(async () => { const error = lost.shift(); if (error) throw error; return 'there'; });
    const got = untilThere(load);
    await vi.runAllTimersAsync();
    expect(await got).toBe('there');
    expect([load.mock.calls.length, heard.mock.calls.length]).toEqual([4, 3]);
  } finally {
    vi.useRealTimers();
  }
});

test('one that never comes although the core answers is given up: Safari keeps the failure of a file that needs another, until the page is loaded anew', async () => {
  vi.useFakeTimers();
  try {
    let isAway = true;
    const reach = vi.fn(async () => { if (isAway) throw new TypeError('Load failed'); return new Response(''); });
    vi.stubGlobal('fetch', reach);
    const load = vi.fn(async () => { throw new TypeError('Importing a module script failed.'); });
    const over = vi.fn();
    untilThere(load, true).catch(over);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(over).not.toHaveBeenCalled();
    isAway = false;
    await vi.advanceTimersByTimeAsync(40_000);
    expect(over.mock.calls[0]![0]).toBeInstanceOf(LostForGood);
    const asked = load.mock.calls.length;
    await vi.advanceTimersByTimeAsync(40_000);
    expect(load).toHaveBeenCalledTimes(asked);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

test('a mistake in the file itself is said at once', async () => {
  const load = vi.fn(async () => { throw new Error('x is not a function'); });
  await expect(untilThere(load)).rejects.toThrow('x is not a function');
  expect(load).toHaveBeenCalledTimes(1);
});
