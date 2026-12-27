import type { Troubles } from '../protocol/troubles.ts';
import type { Topic } from '../protocol/wire.ts';
import type { Environments } from './environment.ts';
import type { Route } from './http.ts';
import { freeAt, full } from './room.ts';
import type { Store } from './store/open.ts';

/** What is amiss with the data itself, for a page that says so wherever one is. */
export function troublesOn({ store, home, environments, named, news, onNews, roomIn = freeAt, everyMs = 10_000 }: {
  store: Store;
  home: string;
  environments: Environments;
  /** The agents by name. */
  named(): Promise<{ id: string; label: string }[]>;
  news(...topics: Topic[]): void;
  onNews(listener: (topics: Topic[]) => void): () => void;
  /** Bytes. What cannot be asked for its room, null, is not called full. */
  roomIn?(folder: string): number | null;
  everyMs?: number;
}) {
  let isFull = false;
  function lost(): Troubles['lost'] {
    const names = new Map(store.projects.list().map(({ id, name }) => [id, name]));
    return [
      ...environments.lost().flatMap(({ agent, project, names: gone }): Troubles['lost'] => {
        if (agent !== undefined) return [{ of: 'agent', id: agent, label: agent, names: gone }];
        const label = names.get(project!);
        return label === undefined ? [] : [{ of: 'project', id: project!, label, names: gone }];
      }),
      ...store.schedules.list().filter(({ begins, secret }) => begins.kind === 'call' && secret === null).map(({ id, name }) => ({ of: 'schedule' as const, id, label: name })),
    ];
  }
  const now = (): Troubles => ({ lost: lost(), isFull });

  let said = JSON.stringify(now());
  const first = JSON.parse(said) as Troubles;
  // For whoever reads the log of a start that nobody sees. Names only, never a value.
  if (first.lost.length > 0) console.error('The key file of the database is gone, so these have to be entered again:', first.lost.map((one) => `${one.label}${'names' in one ? `: ${one.names.join(', ')}` : ''}`).join('; '));
  function tell(): void {
    const next = JSON.stringify(now());
    if (next === said) return;
    said = next;
    news('troubles');
  }
  const off = onNews((topics) => { if (topics.includes('settings') || topics.includes('rounds')) tell(); });
  // A disk says nothing when it fills up or gets room again.
  const look = () => {
    isFull = (roomIn(home) ?? Infinity) < full;
    tell();
  };
  look();
  const timer = setInterval(look, everyMs).unref();

  const routes: Route[] = [{ method: 'GET', path: '/api/troubles', for: 'device', run: async () => {
    const labels = new Map((await named()).map(({ id, label }) => [id, label]));
    const { lost, ...others } = now();
    return { body: { ...others, lost: lost.map((one) => (one.of === 'agent' ? { ...one, label: labels.get(one.id) ?? one.id } : one)) } satisfies Troubles };
  } }];
  return { routes, close(): void { off(); clearInterval(timer); } };
}
