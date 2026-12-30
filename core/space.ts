import { existsSync, readFileSync } from 'node:fs';
import { lstat, opendir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { signal } from '../adapters/processes.ts';
import { SpaceKindSchema, SpaceWishSchema, type Space, type SpaceKind, type SpacePieces } from '../protocol/more-settings.ts';
import type { Topic } from '../protocol/wire.ts';
import { moveOut } from './chats/lodgers.ts';
import { clearedIn, keptFor, type Cleared } from './cleared.ts';
import { spotOf } from './git/look.ts';
import { git, line } from './git/run.ts';
import { dropRefs, keptBelow, ours } from './git/states.ts';
import { removeWorktree, wouldLose, type Loss } from './git/worktree.ts';
import { check, isAtComputer, type Route } from './http.ts';
import { Refusal } from './refusal.ts';
import { copiesOf } from './store/copies.ts';
import type { Store } from './store/open.ts';

/**
 * What takes space, measured beside the work, and taken away piece by piece at the person's word. Only that is offered of which it is known that nobody
 * holds it. What is merely not known stays: whoever keeps something here tomorrow need not say so here. What was cleared can come back for some days.
 */

type Piece = SpacePieces['pieces'][number];
interface Found { bytes: number; pieces: Piece[]; stays: number }
interface Kind {
  /** `tell` hears how much it is so far. Throws `Cut` once `stop` says that it took too long. */
  look(tell: (bytes: number) => void, stop: AbortSignal): Promise<Found>;
  /** Where the piece lies, when it can be moved aside and back as it is. */
  place?(id: string): string;
  /**
   * Else: takes one away for good that was offered a moment ago, and throws when it cannot go. It stays where it is until its days are over, unless it
   * goes to where it can come back from (`atOnce`). `since`: when the person said so.
   */
  take?(id: string, since: number): Promise<void>;
  atOnce?: true;
  after?(): Promise<void> | void;
}
interface Known { bytes: number; state: Space['kinds'][number]['state']; canGo: number; pieces: number; at: number | null }

const day = 24 * 60 * 60_000;
const freshFor = 10 * 60_000;
/** Of the agents' own files only old ones are offered, and no more than a person can look over. */
const oldAfter = 30 * day;
const mostPieces = 1000;

export interface SpacePorts {
  store: Store;
  home: string;
  now(): number;
  news(...topics: Topic[]): void;
  /** Deletes a chat that was put away, for good; refuses when it holds work. */
  deleteChat(chatId: string): Promise<void>;
  isBrowserRunning(): boolean;
  /** Puts a file into the bin of the system, and says whether it did. */
  systemBin(file: string): Promise<boolean>;
  /** Opens the data folder in the file manager. Not there for one who was invited: it is not theirs to take along. */
  openFolder?(folder: string): Promise<void>;
  /** Of chats begun outside: those somebody has open over there. */
  openOutside(): Promise<Set<string>>;
  lookOutside(): Promise<void>;
  limitMs?: number;
}

export function spaceOn(ports: SpacePorts) {
  const { store, home, now, news, openFolder, limitMs = 30_000 } = ports;
  const at = (...parts: string[]) => path.join(home, ...parts);
  const known = new Map<SpaceKind, Known>(SpaceKindSchema.options.map((id) => [id, { bytes: 0, state: 'waiting', canGo: 0, pieces: 0, at: null }]));
  const running = new Map<SpaceKind, AbortController>();
  const aside = clearedIn(at('cleared'));
  /** One after the other: the disk is the person's too. */
  let queue: Promise<unknown> = Promise.resolve();
  let isClosed = false;

  const chats = () => store.chats.lines().map(({ id }) => store.chats.get(id)!);
  const isLiving = (chatId: string) => store.chats.get(chatId)?.runOver === false;

  /** Folders in `folder` with what each takes. */
  async function each(folder: string, tell: (bytes: number) => void, stop: AbortSignal): Promise<{ name: string; bytes: number; at: number }[]> {
    const found = [];
    let before = 0;
    for (const name of await readdir(folder).catch((): string[] => [])) {
      const own = path.join(folder, name);
      const bytes = await sizeOf(own, stop, (more) => tell(before + more));
      before += bytes;
      found.push({ name, bytes, at: (await lstat(own).catch(() => null))?.mtimeMs ?? 0 });
    }
    return found;
  }
  const sum = (all: { bytes: number }[]) => all.reduce((bytes, one) => bytes + one.bytes, 0);
  /** What was found in a folder, and what of it may go. */
  const split = (all: { name: string; bytes: number; at: number }[], mayGo: (one: { name: string; at: number }) => boolean, nameOf: (name: string) => string | null = () => null): Found => {
    const goes = all.filter(mayGo);
    return { bytes: sum(all), pieces: goes.map(({ name, bytes, at }) => ({ id: name, name: nameOf(name), bytes, at })), stays: all.length - goes.length };
  };

  const kinds: Record<SpaceKind, Kind> = {
    chats: {
      async look(tell, stop) {
        const file = at('cindertrack.db');
        let bytes = 0;
        for (const one of [file, `${file}-wal`, ...copiesOf(file)]) bytes += await sizeOf(one, stop);
        tell(bytes);
        const all = store.chats.lines();
        const archived = all.filter((chat) => chat.archivedAt !== null && chat.parentChatId === null);
        const pieces: Piece[] = [];
        for (const { id, title, archivedAt } of archived) {
          await breathe(stop);
          const own = all.filter((chat) => chat.id === id || chat.parentChatId === id);
          if (own.some((chat) => isLiving(chat.id))) continue;
          pieces.push({ id, name: title, at: archivedAt, bytes: own.reduce((bytes, chat) => bytes + store.space.ofChat(chat.id), 0) });
        }
        return { bytes, pieces, stays: all.length - pieces.length };
      },
      take: (id) => ports.deleteChat(id),
      // Rows that are gone leave holes in the file.
      after: () => store.space.shrink(),
    },
    files: {
      async look(tell, stop) {
        const own = await each(at('files'), tell, stop);
        const deleted = own.map(({ name }) => name).filter(store.deleted.has);
        const named = store.space.filesNamed(deleted);
        const found = split(own, ({ name }) => deleted.includes(name) && !named.has(name));
        const bin = await sizeOf(at('bin'), stop);
        if (bin > 0) found.pieces.push({ id: 'bin', name: null, bytes: bin, at: null });
        // What chats without a project made: it goes with its chat.
        return { ...found, bytes: found.bytes + bin + (await sizeOf(at('loose'), stop)) };
      },
      place: (id) => (id === 'bin' ? at('bin') : at('files', id)),
    },
    logs: {
      async look(tell, stop) {
        const all = await each(at('run'), tell, stop);
        const alive = new Set<string>();
        for (const { name } of all) if (await isAlive(at('run', name))) alive.add(name);
        const isRead = (chatId: string | null) => chatId !== null && (store.chats.get(chatId)?.runOver ?? store.deleted.has(chatId));
        return split(all, ({ name, at: made }) => !alive.has(name) && made < now() - day && isRead(chatOf(at('run', name))));
      },
      place: (id) => at('run', id),
    },
    worktrees: {
      async look(tell, stop) {
        const all = await each(at('worktrees'), tell, stop);
        const free = new Set<string>();
        for (const { name } of all) if (await freeWorktree(at('worktrees', name))) free.add(name);
        return split(all, ({ name }) => free.has(name), (name) => name);
      },
      async take(id) {
        const folder = at('worktrees', id);
        const free = await freeWorktree(folder);
        if (!free) throw new Refusal(409, 'has-work', 'It holds work by now, or a chat works in it.');
        const answer = await removeWorktree(folder, { branch: free.branch, into: [], agreed: free.loss.token });
        if (!answer.gone) throw new Refusal(409, 'has-work', 'It changed in this moment.');
        moveOut(store)(folder);
      },
    },
    steps: {
      async look(tell, stop) {
        const pieces: Piece[] = [];
        let bytes = 0;
        for (const [top, name] of await repositories()) {
          await breathe(stop);
          const { goes, stays } = await stepsOf(top);
          const rest = [...stays, '--branches', '--tags', '--remotes', 'HEAD'];
          bytes += await usage(top, [`--glob=${ours}/*`], ['--branches', '--tags', '--remotes', 'HEAD']);
          tell(bytes);
          if (goes.length > 0) pieces.push({ id: top, name, bytes: await usage(top, goes, rest), at: null });
        }
        return { bytes, pieces, stays: 0 };
      },
      async take(id, since) {
        // Git itself clears the objects away, with the next of its own cleanings: hurrying it would take lost work of the person along.
        await dropRefs(id, (await stepsOf(id, since)).goes);
      },
    },
    browser: {
      async look(_, stop) {
        const bytes = await sizeOf(at('browser'), stop);
        const goes = bytes > 0 && !ports.isBrowserRunning();
        return { bytes, pieces: goes ? [{ id: 'browser', name: null, bytes, at: null }] : [], stays: goes || bytes === 0 ? 0 : 1 };
      },
      place: () => at('browser'),
    },
    agents: {
      async look() {
        const all = store.outside.list();
        const goes = await oldOutside();
        return { bytes: sum(all.map(({ size }) => ({ bytes: size }))), pieces: goes, stays: all.length - goes.length };
      },
      atOnce: true,
      async take(id) {
        const [adapter, ...session] = id.split('/');
        const row = store.outside.get(adapter!, session.join('/'))!;
        if (!(await ports.systemBin(row.file)) || existsSync(row.file)) throw new Refusal(409, 'no-bin', 'This computer has no bin it could go into, so it stays.');
      },
      after: () => ports.lookOutside(),
    },
  };

  /** Chats of the agents' own programs that nobody touched for long, that are not ours and that nobody has open. */
  async function oldOutside(): Promise<Piece[]> {
    const open = await ports.openOutside();
    return store.outside.list()
      // One without a file is kept by its agent alone.
      .filter(({ adapter, agentSession, file, changedAt }) => file && changedAt < now() - oldAfter && !open.has(`${adapter}/${agentSession}`))
      .map(({ adapter, agentSession, title, ownTitle, size, changedAt }) => ({ id: `${adapter}/${agentSession}`, name: ownTitle ?? title, bytes: size, at: changedAt, adapter }));
  }

  /** Null: it holds something that is nowhere else, somebody works in it, or a chat that was not put away does. */
  async function freeWorktree(folder: string): Promise<{ branch: string; loss: Loss } | null> {
    const inIt = chats().filter((chat) => isWithin(folder, chat.folder));
    if (inIt.some((chat) => chat.archivedAt === null || isLiving(chat.id))) return null;
    if (store.goals.list().some((goal) => goal.endedAt === null && isWithin(folder, goal.folder))) return null;
    try {
      const branch = line(await git(folder, ['symbolic-ref', '--short', 'HEAD']));
      const loss = await wouldLose(folder, branch);
      const { files, commits, repositories, running, busy, locked } = loss;
      return files.length + commits.length + repositories.length + running.length === 0 && busy === null && !locked ? { branch, loss } : null;
    } catch {
      // Whatever Git cannot tell of is not ours to remove.
      return null;
    }
  }

  /** By the top of each checkout, with the name of a project in it. */
  async function repositories(): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    for (const { path: folder, name } of store.projects.list()) {
      const spot = existsSync(folder) ? await spotOf(folder).catch(() => null) : null;
      if (spot && !found.has(spot.top)) found.set(spot.top, name);
    }
    return found;
  }

  /** What somebody put aside is work, and stays. So does what is a day old: a turn may just be looked at. */
  async function stepsOf(top: string, at = now()): Promise<{ goes: string[]; stays: string[] }> {
    const all = await keptBelow<{ at: number; over?: number }>(top, ours);
    const goes = all.filter(({ ref, note }) => /^refs\/cindertrack\/(turns|steps)\//.test(ref) && (note.over ?? note.at) < at - day).map(({ ref }) => ref);
    return { goes, stays: all.map(({ ref }) => ref).filter((ref) => !goes.includes(ref)) };
  }

  // ---- What was cleared

  /** Without those that are on their way out where they stand. */
  async function look(id: SpaceKind, tell: (bytes: number) => void, stop: AbortSignal): Promise<Found> {
    const found = await kinds[id].look(tell, stop);
    if (kinds[id].place) return found;
    const going = (await cleared()).filter(({ kind }) => kind === id);
    return { ...found, pieces: found.pieces.filter((piece) => !going.some((one) => one.piece === piece.id)) };
  }
  /** A chat that was taken out of what is put away since, also if it is there again, is not meant any more. */
  const isMeant = ({ kind, piece, at: put }: Cleared) => kind !== 'chats' || store.chats.get(piece)?.archivedAt === put;
  const cleared = async (): Promise<Cleared[]> => (await aside.list()).filter(isMeant);

  /** For good. What stood where it was has to be free still: somebody may have gone on with it. */
  async function end({ id, kind, piece, since }: Cleared): Promise<void> {
    const { place, take, after } = kinds[kind];
    if (!place) {
      if (!(await lookNow(kind, true)).pieces.some((one) => one.id === piece)) {
        await aside.drop(id);
        throw new Refusal(409, 'stays', 'It is in use by now, or gone already.');
      }
      await take!(piece, since);
    }
    await aside.drop(id);
    await after?.();
  }

  async function putBack({ id, kind, piece }: Cleared): Promise<void> {
    const place = kinds[kind].place?.(piece);
    // Cut off before it was moved, it is where it was.
    if (!place || !aside.hasThing(id)) return aside.drop(id);
    if (kind === 'browser' && existsSync(place)) {
      if (ports.isBrowserRunning()) throw new Refusal(409, 'browser-open', 'Close the pages in the app\'s browser first.');
      // Two profiles cannot be one, so the newer one goes the same way.
      await aside.add({ kind, piece, name: null, bytes: await sizeOf(place, AbortSignal.timeout(limitMs)), at: null, since: now() }, place);
    }
    await aside.putBack(id, place);
  }

  /** What had its days. */
  let ending: Promise<void> | null = null;
  const late = (): Promise<void> => (ending ??= (async () => {
    for (const one of await aside.list()) {
      if (isClosed) return;
      if (!isMeant(one)) await aside.drop(one.id);
      else if (one.since < now() - keptFor) {
        await end(one).catch(async (error) => {
          // Too much to look through right now is no reason to forget it.
          if (error instanceof Refusal && error.code === 'too-slow') return;
          console.error(`${one.piece} (${one.kind}) was cleared a week ago and stays:`, error.message);
          await aside.drop(one.id);
        });
        measure(one.kind);
      }
    }
  })().finally(() => (ending = null)));
  const looks = setInterval(() => void late().catch((error) => console.error('What was cleared could not be looked through:', error)), 10 * 60_000).unref();

  // ---- Measuring

  function measure(id: SpaceKind): void {
    if (isClosed || running.has(id)) return;
    const stop = new AbortController();
    running.set(id, stop);
    known.set(id, { ...known.get(id)!, state: known.get(id)!.at === null ? 'waiting' : 'measuring' });
    queue = queue.then(async () => {
      if (isClosed) return;
      const before = known.get(id)!;
      known.set(id, { ...before, state: 'measuring' });
      news('space');
      const timer = setTimeout(() => stop.abort(), limitMs);
      let soFar = 0;
      let toldAt = Date.now();
      const tell = (bytes: number) => {
        soFar = bytes;
        if (before.at !== null) return;
        known.set(id, { ...known.get(id)!, bytes });
        if (Date.now() - toldAt < 500) return;
        toldAt = Date.now();
        news('space');
      };
      try {
        const { bytes, pieces } = await look(id, tell, stop.signal);
        known.set(id, { bytes, state: 'known', canGo: sum(pieces), pieces: pieces.length, at: now() });
      } catch (error) {
        if (!(error instanceof Cut)) console.error(`The space of ${id} could not be measured:`, error);
        known.set(id, { ...before, bytes: Math.max(soFar, before.bytes), state: 'cut', at: now() });
      } finally {
        clearTimeout(timer);
      }
    }).finally(() => {
      running.delete(id);
      if (!isClosed) news('space');
    });
  }

  const listed = ({ pieces, stays }: Found): SpacePieces => ({ pieces: pieces.sort((a, b) => b.bytes - a.bytes).slice(0, mostPieces), stays });
  async function lookNow(id: SpaceKind, isAll = false): Promise<Found> {
    try {
      return await (isAll ? kinds[id].look : look.bind(null, id))(() => {}, AbortSignal.timeout(limitMs));
    } catch (error) {
      if (error instanceof Cut) throw new Refusal(503, 'too-slow', 'It takes too long to look through this. Nothing was removed.');
      throw error;
    }
  }

  const routes: Route[] = [
    {
      method: 'GET',
      path: '/api/space',
      for: 'device',
      async run({ query }) {
        for (const [id, { at }] of known) if (query.get('again') === '1' || at === null || now() - at > freshFor) measure(id);
        const kinds = [...known].map(([id, one]) => ({ id, ...one }));
        const all = (await cleared()).map(({ id, kind, piece, name, bytes, since }) => ({ id, kind, piece, name, bytes, goesAt: since + keptFor }));
        return { body: { kinds, cleared: all, ...(openFolder && { folder: home }) } satisfies Space };
      },
    },
    { method: 'GET', path: '/api/space/:kind', for: 'device', run: async ({ params }) => ({ body: listed(await lookNow(check(SpaceKindSchema, params.kind))) }) },
    {
      method: 'POST',
      path: '/api/space/:kind',
      for: 'device',
      takes: 512 * 1024,
      async run({ params, body }) {
        const kind = check(SpaceKindSchema, params.kind);
        const gone: string[] = [];
        const left: { id: string; why: string }[] = [];
        const { ids } = check(SpaceWishSchema, body);
        // The names come from outside: only what would be offered now goes, whatever was seen before.
        const offered = new Map((await lookNow(kind)).pieces.map((piece) => [piece.id, piece]));
        const { place, take, atOnce, after } = kinds[kind];
        for (const id of new Set(ids)) {
          try {
            const piece = offered.get(id);
            if (!piece) throw new Refusal(409, 'stays', 'It is in use by now, or gone already.');
            if (atOnce) await take!(id, now());
            else await aside.add({ kind, piece: id, name: piece.name, bytes: piece.bytes, at: piece.at, since: now() }, place?.(id) ?? null);
            gone.push(id);
          } catch (error) {
            if (!(error instanceof Error)) throw error;
            left.push({ id, why: error.message });
          }
        }
        if (atOnce && gone.length > 0) await after?.();
        measure(kind);
        return { body: { ...listed(await lookNow(kind)), gone, left } };
      },
    },
    { method: 'POST', path: '/api/space/cleared/:id/back', for: 'device', run: ({ params }) => ofCleared(params.id!, putBack) },
    { method: 'DELETE', path: '/api/space/cleared/:id', for: 'device', run: ({ params }) => ofCleared(params.id!, end) },
    {
      method: 'POST',
      path: '/api/space/folder/open',
      for: 'device',
      async run({ address }) {
        if (!openFolder || !isAtComputer(address)) throw new Refusal(409, 'not-here', 'A program is opened only from a page on the computer itself.');
        await openFolder(home);
        return {};
      },
    },
  ];
  async function ofCleared(id: string, work: (one: Cleared) => Promise<void>): Promise<{ body: object }> {
    const one = (await cleared()).find((note) => note.id === id);
    if (!one) throw new Refusal(404, 'not-found', 'This is gone already, or is back where it was.');
    await work(one);
    measure(one.kind);
    news('space');
    return { body: {} };
  }

  return {
    routes,
    /** Ends what had its days. By itself it happens every ten minutes. */
    late,
    async close(): Promise<void> {
      isClosed = true;
      clearInterval(looks);
      for (const stop of running.values()) stop.abort();
      await queue;
      await ending;
    },
  };
}

class Cut extends Error {}

/** Lets others go first. */
function breathe(stop: AbortSignal): Promise<void> {
  if (stop.aborted) return Promise.reject(new Cut());
  return new Promise((resolve) => setImmediate(resolve));
}

/** What a file or a folder takes on the disk, links not followed. */
export async function sizeOf(place: string, stop: AbortSignal, tell: (bytes: number) => void = () => {}): Promise<number> {
  const stats = await lstat(place).catch(() => null);
  if (!stats) return 0;
  let bytes = stats.blocks * 512;
  if (!stats.isDirectory()) return bytes;
  const folder = await opendir(place).catch(() => null);
  if (!folder) return bytes;
  for await (const entry of folder) {
    if (stop.aborted) throw new Cut();
    bytes += await sizeOf(path.join(place, entry.name), stop, (more) => tell(bytes + more));
    tell(bytes);
  }
  return bytes;
}

const isWithin = (folder: string, one: string) => one === folder || one.startsWith(folder + path.sep);

/** The objects that only `these` hold. */
async function usage(top: string, these: string[], others: string[]): Promise<number> {
  return Number(line(await git(top, ['rev-list', '--objects', '--disk-usage', ...these, '--not', ...others], { ok: [0, 128] }))) || 0;
}

/** The chat a runner was begun for. */
function chatOf(folder: string): string | null {
  try {
    return (JSON.parse(readFileSync(path.join(folder, 'start.json'), 'utf8')) as { input: { chatId: string } }).input.chatId;
  } catch {
    return null;
  }
}

async function isAlive(folder: string): Promise<boolean> {
  try {
    const { pid, ended } = JSON.parse(await readFile(path.join(folder, 'state.json'), 'utf8')) as { pid: number; ended?: unknown };
    return !ended && signal(pid, 0);
  } catch {
    return false;
  }
}
