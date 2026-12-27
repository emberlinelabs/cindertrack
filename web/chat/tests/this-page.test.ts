import { afterEach, beforeEach, expect, test, vi } from 'vitest';

/** The code of a window that has just been loaded, on whatever stands in its store. */
async function load(): Promise<string> {
  vi.resetModules();
  return (await import('../rewrite.ts')).thisPage();
}
beforeEach(() => sessionStorage.clear());
afterEach(() => vi.restoreAllMocks());

test('a window that is opened out of another has a name of its own; a reload keeps it, also of an app the phone has ended', async () => {
  const first = await load();
  // The new window begins with a copy of all that lies in the store by then.
  const second = await load();
  expect(second).not.toBe(first);
  sessionStorage.clear();
  const mine = await load();
  window.dispatchEvent(new Event('pagehide'));
  expect([...Array(sessionStorage.length).keys()].map((at) => sessionStorage.getItem(sessionStorage.key(at)!))).toHaveLength(1);
  sessionStorage.setItem('cindertrack.page', mine);
  expect(await load()).toBe(mine);
  sessionStorage.clear();
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  document.dispatchEvent(new Event('visibilitychange'));
  expect(sessionStorage.getItem('cindertrack.page')).not.toBeNull();
});
