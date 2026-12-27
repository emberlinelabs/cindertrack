import { useEffect } from 'react';
import { z } from 'zod';
import { ask } from '../live/ask.ts';
import { codeIn, leaveCode, shouldInstallFirst } from './code.ts';

/**
 * Safari on an iPhone tells no page that it is being put on the Home Screen, and the app there starts without this sign-in. So a page that is in
 * leaves it a fresh code whenever it comes into view: the one it came in with is spent.
 */
export function useCodeForHomeScreen(): void {
  useEffect(() => {
    if (!shouldInstallFirst()) return;
    const leave = () => {
      if (document.visibilityState !== 'visible') return;
      // Without one the app on the Home Screen asks for a code, as before.
      ask(z.object({ code: z.string() }), '/api/codes', { method: 'POST' }).then(({ code }) => leaveCode(codeIn(code)), () => {});
    };
    leave();
    document.addEventListener('visibilitychange', leave);
    return () => document.removeEventListener('visibilitychange', leave);
  }, []);
}
