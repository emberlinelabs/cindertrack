import type { Awake } from '../protocol/more-settings.ts';
import type { Topic } from '../protocol/wire.ts';
import { commandFor, createHold } from '../runner/awake.ts';
import type { Route } from './http.ts';
import type { Store } from './store/open.ts';

/** The setting: `never`, `working` (at first) or `always`. */
export const keepAwake = 'keep-awake';
export const mayStayAwake = (rows: Pick<Store['settings'], 'get'>): boolean => rows.get('all', keepAwake) !== 'never';

const lookEvery = 5_000;

/** A turn that runs, a ring that waits to be sent, a run of a schedule from its check on; not a chat that is only open, nor what runs behind it. */
export function reasonsOf(store: Store): Omit<Awake['by'], 'people'> {
  const chats = store.chats.atWork().map((id) => ({ id, title: store.chats.get(id)!.title }));
  const matters = store.settings.get('all', 'push-matters') as { waiting?: unknown[] } | null;
  const runs = store.scheduleRuns.open().filter(({ state }) => state === 'checking' || state === 'starting').map(({ id, scheduleId }) => ({ id, name: store.schedules.get(scheduleId)?.name ?? '' }));
  return { chats, rings: matters?.waiting?.length ?? 0, runs };
}

/** Keeps the computer awake for as long as there is a reason to, and says which. While the core is away each runner does it for its own turn. */
export function awakeOn(ports: { store: Store; news(...topics: Topic[]): void; onNews(listener: (topics: Topic[]) => void): () => void; environment: NodeJS.ProcessEnv; graceMs?: number; /** What the other people on this computer have at work. */ others?(): number }) {
  const { store, news, environment, graceMs, others = () => 0 } = ports;
  const hold = createHold({ command: commandFor(process.platform, process.pid, environment), graceMs, changed: () => news('awake') });
  let before = '';

  const reasons = (): Awake['by'] => ({ ...reasonsOf(store), people: others() });
  const settingNow = (): Awake['setting'] => {
    const set = store.settings.get('all', keepAwake);
    return set === 'never' || set === 'always' ? set : 'working';
  };

  function look(): void {
    const setting = settingNow();
    const by = reasons();
    const hasReason = by.chats.length + by.rings + by.runs.length + by.people > 0;
    hold.need(setting === 'always' || (setting === 'working' && hasReason));
    const now = JSON.stringify([setting, by]);
    if (now !== before) news('awake');
    before = now;
  }

  // Many changes of one moment are one look; what a clock ends, such as a ring that is dropped, is seen by the next.
  let soon: NodeJS.Timeout | undefined;
  const lookSoon = () => void (soon ??= setTimeout(() => {
    soon = undefined;
    look();
  }, 100));
  const off = [store.onChange(lookSoon), ports.onNews((topics) => { if (['settings', 'rounds', 'people'].some((topic) => topics.includes(topic as Topic))) lookSoon(); })];
  const timer = setInterval(look, lookEvery).unref();
  look();

  const routes: Route[] = [{
    method: 'GET',
    path: '/api/awake',
    for: 'device',
    run: () => ({ body: { setting: settingNow(), state: hold.state, by: reasons() } satisfies Awake }),
  }];
  return {
    routes,
    close(): void {
      clearInterval(timer);
      clearTimeout(soon);
      for (const one of off) one();
      hold.end();
    },
  };
}
