import { createRoot } from 'react-dom/client';
import { AgentsSchema, SettingsSchema } from '../protocol/services.ts';
import { App } from './app.tsx';
import { thisPage } from './chat/rewrite.ts';
import './frame/desktop.ts';
import type { Layout } from './frame/look.ts';
import { fetchTalk, fetchTrack } from './frame/pieces.tsx';
import { fetchShape } from './frame/shape.ts';
import { hasTrack } from './layouts/places.ts';
import { askAhead } from './live/answers.ts';
import { openLive } from './live/here.ts';
import { meet, proof, whose } from './live/key.ts';
import { readLastSeen } from './live/last-seen.ts';
import { keepApp, startRings } from './rings/rings.ts';
import { askedByBrowser, setLanguage } from './words/words.ts';

// Before anybody can open another window out of this one.
thisPage();
// Beside the list where the address asks for a chat; else after it, or it would take the line from what is seen first (`frame/shell.tsx`).
if (/^\/(?:chat|goals?)\b/.test(location.pathname)) void fetchTalk();
// Whoever does not answer now is asked again by the line. Only a page that knows nothing yet waits for it.
const met = meet().catch(() => {});
/**
 * Asked for in the head of the page they would hold up the scripts, before which nothing is written. `patience`: over a very slow line one reads sooner
 * in the letters of the device, which are cut to the same width.
 */
const letters = (patience = 1000) => Promise.race([
  Promise.all(['Geist', 'Geist Mono'].map((face) => document.fonts.load(`1em "${face}"`))),
  new Promise((resolve) => setTimeout(resolve, patience)),
]).catch(() => {});
/** Not awaited by the file itself: the list of the sheets needs something of this file, and would wait for its end while it waits for the sheets. */
async function begin() {
  // `public/first.js` has set how the page looked last; drawn before what that needs is there, it would change under the eyes.
  const { shape, palette, layout } = document.documentElement.dataset;
  // The line of `track` first: it wants more words, and those then come together with the others.
  const canDraw = Promise.all([letters(), hasTrack[layout as Layout] && fetchTrack(), setLanguage(askedByBrowser()), fetchShape(shape, palette)]);
  // The line does not wait for what is only drawn.
  const before = await readLastSeen(whose());
  if (!before) await met;
  openLive({ ready: met, before });
  // Beside the line and not after it: over a slow network that is one way there and back less before anything is seen.
  if (proof()) void met.then(() => {
    askAhead(SettingsSchema, '/api/settings');
    askAhead(AgentsSchema, '/api/agents');
  });
  startRings();
  void keepApp().catch(() => {});
  await canDraw;
  createRoot(document.getElementById('root')!).render(<App />);
}
void begin();
