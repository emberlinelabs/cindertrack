// The screens of numbers and schedules in the whole app, with made-up data and no core: /stats/show.html?layout=beside&look=day&palette=clay&shape=affect&language=de&size=big&at=/settings/stats
import { createRoot } from 'react-dom/client';
import { App } from '../app.tsx';
import { wear, type Layout, type Look, type Palette } from '../frame/look.ts';
import type { Shape } from '../frame/shape.ts';
import { answers, socketOf } from '../frame/show-world.ts';
import { flowOf, flowOfGoal } from '../flow/show-world.ts';
import { openLive } from '../live/here.ts';
import { setLanguage, wantWords } from '../words/words.ts';
import { runsOfSchedule, schedulesOf } from '../schedules/show-world.ts';
import { planHistoryOf, plansOf } from './plans/show-world.ts';
import { activityOf, askedOf, chatStatsOf, effortsOf, ofProvider, planOf, statsOf, type Size } from './show-world.ts';

const asked = new URLSearchParams(location.search);
const scene = { layout: asked.get('layout') ?? 'inline', look: asked.get('look') ?? 'night', name: '', palette: asked.get('palette') ?? 'cinder', shape: asked.get('shape') ?? 'cinder', language: asked.get('language') ?? 'en' };
const size = (asked.get('size') ?? 'full') as Size;
history.replaceState(null, '', asked.get('at') ?? '/settings/stats');
wear({ layout: scene.layout as Layout, look: scene.look as Look, palette: scene.palette as Palette, shape: scene.shape as Shape });
const others = answers(scene);
const real = window.fetch;
window.fetch = async (input, init) => {
  const address = new URL(String(input), location.origin);
  if (!address.pathname.startsWith('/api/')) return real(input, init);
  const query = address.searchParams;
  const runsAt = /^\/api\/rounds\/(\w+)\/runs$/.exec(address.pathname)?.[1];
  const [adapter, begins] = [query.get('adapter'), Number(query.get('begins'))];
  const day = (at: number) => new Date(at).toLocaleDateString('sv');
  const periods = begins ? planHistoryOf(adapter!).meters.find(({ id }) => id === query.get('meter'))?.periods : undefined;
  const period = periods?.find(({ from }) => Math.abs(from - begins) < 86_400_000);
  // Of whom a price is known, it is here also known what a plan holds.
  const isKnown = !period || period.spent.some(({ price }) => price !== null);
  const used = () => statsOf(size, period ? day(period.from) : query.get('from')!, period ? day(period.to - 86_400_000) : query.get('to')!);
  const said = address.pathname === '/api/stats' ? (adapter ? ofProvider(used(), adapter, isKnown ? (period?.share ?? 0) : null) : used())
    : address.pathname === '/api/stats/by-effort' ? effortsOf(adapter ?? undefined, isKnown)
    : address.pathname === '/api/stats/asked' ? askedOf(size)
    : address.pathname.startsWith('/api/plan') ? (size === 'full' ? plansOf() : planOf(size))
    : address.pathname === '/api/stats/plan' ? planHistoryOf(size === 'full' ? query.get('adapter')! : 'codex')
    : address.pathname === '/api/stats/activity' ? activityOf(size)
    : /^\/api\/chats\/\w+\/stats$/.test(address.pathname) ? chatStatsOf(size)
    : address.pathname === '/api/rounds' ? { schedules: schedulesOf(size) }
    : address.pathname === '/api/rounds/times' ? { next: [1, 2, 3].map((days) => new Date(Date.now() + days * 86_400_000).setHours(9, 0, 0, 0)) }
    : address.pathname.endsWith('/flow') ? (address.pathname.startsWith('/api/goals/') ? flowOfGoal(size) : flowOf(size))
    : address.pathname === '/api/awake' ? { setting: size === 'big' ? 'always' : 'working', state: 'free', by: { chats: [], rings: 0, runs: [] } }
    : runsAt ? { runs: runsOfSchedule(runsAt, size) }
    : others(String(input), init?.body ? JSON.parse(String(init.body)) : undefined);
  return said ? Response.json(said) : Response.json({ error: { code: 'not-found', text: 'There is no such thing here.' } }, { status: 404 });
};
openLive({ open: socketOf(scene), page: async () => ({ items: [], epoch: 0, more: false }) });
// A trial page has every text at once.
void wantWords(2);
await setLanguage(scene.language);
createRoot(document.getElementById('root')!).render(<App />);
