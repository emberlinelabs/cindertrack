import { existsSync } from 'node:fs';

import { TidiedSchema, TidyWishSchema, type Tidied } from '../../protocol/more-settings.ts';
import type { Request } from '../../protocol/git.ts';
import type { Topic } from '../../protocol/wire.ts';
import { changes, spelling, spotOf } from '../git/look.ts';
import { nameIn } from '../git/whose.ts';
import { check, type Route } from '../http.ts';
import type { Chat } from '../store/chats.ts';
import type { Store } from '../store/open.ts';
import type { Clock } from './clock.ts';

const hour = 60 * 60_000;
const day = 24 * hour;
/** The settings, for all projects. */
export const tidyAfter = 'tidy-after';
export const tidyLanded = 'tidy-landed';
/** What was put away and nobody has looked at yet. */
const tidied = 'tidied';
/** So long after its work came home a chat is let be: the person may yet have something to say. */
const restsFor = hour;

export interface TidyPorts {
  store: Store;
  clock: Clock;
  news(...topics: Topic[]): void;
  isBusy(chatId: string): boolean;
  /** The pull request of the branch this folder is on. */
  requestOf(folder: string, branch: string): Promise<Pick<Request, 'state'> | { state: string } | null>;
}

/**
 * Puts chats away that nobody has touched for so many days, or whose work has come home, when the person chose that. Never one that is pinned,
 * asks, works, sleeps, waits with a message or a draft, leads an open goal, or has changes of its own that are not committed.
 */
export function tidyOn({ store, clock, news, isBusy, requestOf }: TidyPorts) {
  let callOff = () => {};
  let isClosed = false;
  let looking: Promise<void> | null = null;

  const daysOf = () => Number(store.settings.get('all', tidyAfter) ?? 0) || null;

  /** Files that are open in a folder now, read once in a pass however many chats work there. Null: it cannot be known. */
  type Open = Map<string, Promise<{ top: string; names: Set<string>; spell: (file: string) => string } | null>>;
  function openIn(folder: string, known: Open) {
    const read = known.get(folder) ?? (async () => {
      // One that is gone holds nothing any more.
      const spot = existsSync(folder) ? await spotOf(folder) : null;
      if (!spot) return { top: folder, names: new Set<string>(), spell: (file: string) => file };
      const spell = await spelling(spot.top);
      return { top: spot.top, names: new Set((await changes(spot.top)).map(({ path }) => spell(path))), spell };
    })().catch(() => null);
    known.set(folder, read);
    return read;
  }

  /** In a folder it shares it is enough that it once wrote in a file that is open now. */
  async function hasOpenWork({ id, folder, branch, createdAt }: Chat, known: Open): Promise<boolean> {
    const open = await openIn(folder, known);
    if (open === null) return true;
    if (open.names.size === 0) return false;
    if (branch !== null) return true;
    return store.deedsSince(createdAt, id).some((deed) => {
      const name = nameIn(open.top, deed.path);
      return name !== null && open.names.has(open.spell(name));
    });
  }

  /** The last goal of a chat has come home, by a landing or by the merge of its request, and nothing was said since. */
  async function isHome(chat: Chat): Promise<boolean> {
    const goal = store.goals.list().filter(({ leadChatId, state }) => leadChatId === chat.id && state === 'done').sort((a, b) => b.endedAt! - a.endedAt!)[0];
    if (!goal || goal.endedAt! > clock.now() - restsFor || chat.changedAt > goal.endedAt!) return false;
    const landed = store.settings.get(goal.id, 'landed') as { how?: string } | null;
    if (landed?.how !== 'pull-request') return landed !== null;
    return goal.branch !== null && (await requestOf(goal.folder, goal.branch).catch(() => null))?.state === 'merged';
  }

  /** `since`: nobody has touched it since then. */
  function mayGo(id: string, since: number): boolean {
    return store.chats.untouched(since, id).length > 0 && !isBusy(id);
  }

  async function pass(): Promise<void> {
    const [days, landed] = [daysOf(), store.settings.get('all', tidyLanded) === true];
    if (days === null && !landed) return;
    const late = days === null ? -Infinity : clock.now() - days * day;
    const known: Open = new Map();
    const gone: string[] = [];
    // Of those that rest at all: whose work came home does not have to wait for its days.
    for (const chat of store.chats.untouched(landed ? clock.now() - restsFor : late)) {
      if (isClosed) return;
      const isLate = Math.max(chat.changedAt, chat.touchedAt ?? chat.createdAt) < late;
      if (!isLate && !(landed && (await isHome(chat)))) continue;
      if (await hasOpenWork(chat, known)) continue;
      const isGone = store.inOne(() => {
        // Somebody may have come back to it while the files were looked at.
        if (isClosed || !mayGo(chat.id, isLate ? late : clock.now() - restsFor)) return false;
        return store.chats.change(chat.id, { archivedAt: clock.now() });
      });
      if (isGone) gone.push(chat.id);
    }
    if (gone.length === 0) return;
    const before = noted();
    store.settings.set('all', tidied, { at: clock.now(), ids: [...new Set([...before.ids, ...gone])] });
    news('tidied');
  }

  function noted(): { at: number; ids: string[] } {
    const { at = 0, ids = [] } = (store.settings.get('all', tidied) ?? {}) as { at?: number; ids?: string[] };
    return { at, ids };
  }
  /** Those that are still away as they were put. */
  const still = () => noted().ids.filter((id) => (store.chats.get(id)?.archivedAt ?? null) !== null);

  function look(): Promise<void> {
    callOff();
    if (isClosed) return Promise.resolve();
    callOff = clock.at(clock.now() + hour, () => void look());
    looking ??= pass().catch((error) => console.error('Old chats could not be put away:', error)).finally(() => (looking = null));
    return looking;
  }

  const answer = (): Tidied => TidiedSchema.parse({ chats: still().map((id) => ({ id, title: store.chats.get(id)!.title })) });
  const routes: Route[] = [
    { method: 'GET', path: '/api/tidied', for: 'device', run: () => ({ body: answer() }) },
    {
      method: 'POST', path: '/api/tidied', for: 'device',
      run({ body }) {
        const { back } = check(TidyWishSchema, body);
        store.inOne(() => {
          // Touched now: else the next look would put them away again.
          if (back) for (const id of still()) store.chats.change(id, { archivedAt: null, touchedAt: clock.now() });
          store.settings.set('all', tidied, null);
        });
        news('tidied');
        return { body: answer() };
      },
    },
  ];

  return {
    routes,
    /** Looks now, and from then on once an hour. */
    look,
    close(): void {
      isClosed = true;
      callOff();
    },
  };
}
