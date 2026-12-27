import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { takeLeftCode } from '../code.ts';
import { useCodeForHomeScreen } from '../home-screen.ts';

const codes = ['K7Q4-M2XP', 'ABCD-2345'];
/** The page stands at plain http here, where a browser keeps no `Secure` cookie: what is left has to get over all the same. */
function world(agent: string) {
  document.cookie = 'cindertrack-code=SPENT222; Path=/';
  const asked = vi.fn(async () => Response.json({ code: codes[asked.mock.calls.length - 1] }));
  vi.stubGlobal('fetch', asked);
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(agent);
  return { asked, kept: () => document.cookie };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('Safari on an iPhone leaves the app on the Home Screen a code that is not spent, a fresh one each time it is looked at', async () => {
  const { asked, kept } = world('Mozilla/5.0 (iPhone; CPU iPhone OS 19_2 like Mac OS X)');
  const { unmount } = renderHook(useCodeForHomeScreen);
  await waitFor(() => expect(kept()).toBe('cindertrack-code=K7Q4M2XP'));
  document.dispatchEvent(new Event('visibilitychange'));
  await waitFor(() => expect(kept()).toBe('cindertrack-code=ABCD2345'));
  expect([takeLeftCode(), takeLeftCode()]).toEqual(['ABCD2345', null]);
  unmount();
  document.dispatchEvent(new Event('visibilitychange'));
  expect(asked).toHaveBeenCalledTimes(2);
});

test('elsewhere no code is made: there an installed app shares the sign-in', () => {
  const { asked } = world('Mozilla/5.0 (Linux; Android 16) Chrome/140');
  renderHook(useCodeForHomeScreen);
  expect(asked).not.toHaveBeenCalled();
});
