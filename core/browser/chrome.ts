import { existsSync } from 'node:fs';
import type { Browser as Chrome, LaunchOptions } from 'playwright-core';

import { Refusal } from '../refusal.ts';

const options: LaunchOptions = {
  // Off by default in Playwright, which is made for one's own pages. These are strangers'.
  chromiumSandbox: true,
  // The core ends by its own hand, and closes the browser then.
  handleSIGINT: false,
  handleSIGTERM: false,
  handleSIGHUP: false,
  // As in every browser, a page opens a window only when somebody pressed something.
  ignoreDefaultArgs: ['--disable-popup-blocking'],
  args: [
    // Pictures as sharp as a good screen; who has a lesser one asks for fewer dots.
    '--force-device-scale-factor=2',
    // The hand on the screen is smooth itself; Chrome's own movement would run on after it has stopped.
    '--disable-smooth-scrolling',
    // Calls between pages would go around the proxy. The second is what a Chromium without its own window understands.
    '--webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--disable-quic',
  ],
};
const places = ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/Applications/Chromium.app/Contents/MacOS/Chromium'];

/** The browsers that may do, the best first. */
const ways = (): LaunchOptions[] => [
  { channel: 'chrome' },
  { channel: 'chromium' },
  { channel: 'msedge' },
  ...places.filter(existsSync).map((executablePath) => ({ executablePath })),
];

/** Playwright alone costs some 30 MB, so it is loaded only once somebody opens an address. */
const withPlaywright = async (its: LaunchOptions) => (await import('playwright-core')).chromium.launch(its);

/** Starts the first browser that is there, without a window. It ends with this process, also when that is killed. */
export async function startChrome(launch: (options: LaunchOptions) => Promise<Chrome> = withPlaywright): Promise<Chrome> {
  for (const way of ways()) {
    try {
      return await launch({ ...options, ...way });
    } catch (error) {
      if (/is not found|doesn't exist|not supported on/.test((error as Error).message)) continue;
      console.error('The browser did not start:', error);
      throw new Refusal(500, 'no-start', 'The browser on this computer did not start. The window of CinderTrack says why.');
    }
  }
  throw new Refusal(501, 'no-chrome', 'There is no Chrome on this computer. Install it from https://www.google.com/chrome and try again.');
}
