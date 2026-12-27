// The whole app with the chats of the drawn pages and no core: /frame/show.html?layout=beside&look=day&palette=ash&shape=affect&start=forge&scene=first|signed-out|no-core&dir=rtl&at=/chat/smooth&language=vi
import { createRoot } from 'react-dom/client';
import { App } from '../app.tsx';
import { openLive } from '../live/here.ts';
import { setLanguage, wantWords } from '../words/words.ts';
import { wear, type Layout, type Look, type Palette } from './look.ts';
import type { Shape } from './shape.ts';
import { answers, inHebrew, socketOf } from './show-world.ts';

const asked = new URLSearchParams(location.search);
const scene = { layout: asked.get('layout') ?? 'inline', look: asked.get('look') ?? 'night', name: asked.get('scene') ?? '', palette: asked.get('palette') ?? 'cinder', shape: asked.get('shape') ?? 'cinder', startScene: asked.get('start') ?? 'none', language: asked.get('language') ?? 'en' };
history.replaceState(null, '', asked.get('at') ?? '/chat/smooth');
if (asked.get('dir') === 'rtl') inHebrew();
wear({ layout: scene.layout as Layout, look: scene.look as Look, palette: scene.palette as Palette, shape: scene.shape as Shape });
const answer = answers(scene);
const real = window.fetch;
window.fetch = async (input, init) => {
  const address = String(input);
  if (!address.startsWith('/api/')) return real(input, init);
  const said = answer(address, init?.body ? JSON.parse(String(init.body)) : undefined);
  return said ? Response.json(said) : Response.json({ error: { code: 'not-found', text: 'There is no such thing here.' } }, { status: 404 });
};
openLive({ open: socketOf(scene), page: async () => ({ items: [], epoch: 0, more: false }) });
// A trial page has every text at once.
void wantWords(2);
await setLanguage(scene.language);
if (asked.get('dir') === 'rtl') {
  // The app sets the direction with its language, and there is none yet that goes this way.
  const { documentElement: page } = document;
  const turn = () => { if (page.dir !== 'rtl') page.dir = 'rtl'; };
  new MutationObserver(turn).observe(page, { attributeFilter: ['dir'] });
  turn();
}
createRoot(document.getElementById('root')!).render(<App />);
