import { existsSync, realpathSync, watch, type FSWatcher } from 'node:fs';
import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

import { unlessGone } from '../../adapters/chat-files.ts';
import type { Adapter, OutsideEvent } from '../../adapters/contract.ts';
import { kindOf } from '../../adapters/pictures.ts';
import type { AgentOptions } from '../../protocol/commands.ts';
import { mostAttached, type Attachment } from '../../protocol/events.ts';
import type { Item } from '../../protocol/items.ts';
import type { OutsideLine, OutsideTrouble } from '../../protocol/outside.ts';
import type { Page } from '../../protocol/wire.ts';
import { worktrees } from '../git/worktree.ts';
import { plain } from '../plain.ts';
import { Refusal } from '../refusal.ts';
import { saidFor, wordsIn } from '../words/words.ts';
import { openStore, type Store } from '../store/open.ts';
import type { Course, FoundRow, OutsideRow } from '../store/outside.ts';
import type { Files } from './files.ts';
import { goesOnIn } from './goes-on.ts';
import { cameWith } from './other-agent.ts';
import { weave, type Part } from './parts.ts';

export interface TakeOver {
  adapter: string;
  id: string;
  /** Of the new chat. */
  chatId: string;
  projectId: string;
  options: AgentOptions;
  /** The person was told that it may still be open and wants it all the same. It does not help where it is open for certain. */
  anyway?: boolean;
}

/** When the last complete look began. */
const seenAt = 'outside-seen';
/** Folders whose chats are not listed, nor those of the folders below them: a list of paths, set for `all`. */
export const skippedFolders = 'outside-skip';

const isIn = (folder: string, place: string) => folder === place || folder.startsWith(place.endsWith(path.sep) ? place : place + path.sep);

export type Outside = ReturnType<typeof createOutside>;

/** Finds, shows and takes over chats of the agents' own programs. */
export function createOutside(parts: {
  store: Store;
  adapters: Adapter[];
  environment: NodeJS.ProcessEnv;
  /** Whether it was a chat of ours that a person deleted, and nothing was said in it since: `changedAt` is when something last was. */
  isForgotten?(adapter: string, agentSession: string, changedAt: number): boolean;
  /** How long news of the disk are gathered before one look. */
  waitMs?: number;
  /** How long an agent whose program has to be started for its list is left alone after it told it: less than the five minutes after which a page asks again. */
  askAgainMs?: number;
  /** The rows of this chat have just come, all at once: called within the step that wrote them. */
  brought?(chatId: string): void;
  /** What an agent itself calls a session, of ours too, each time its files are looked at. */
  named?(adapter: string, agentSession: string, title: string): void;
  files: Pick<Files, 'keep'>;
  language(): string;
  now(): number;
}) {
  const { store, environment, isForgotten = () => false, waitMs = 2_000, askAgainMs = 4 * 60_000, brought = () => {}, named = () => {}, files, language, now } = parts;
  const all = new Map(parts.adapters.map((adapter) => [adapter.id, adapter]));
  const goesOn = goesOnIn({
    store, adapters: all, environment, language, now,
    rowsOf: (chatId, events) => folding((scratch, fold) => {
      fold(events.map((one) => withPictures(one, keepFor(chatId))));
      return scratch.olderRows('c', Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 1).items;
    }),
  });
  /** Those whose chats are listed. */
  const adapters = new Map(parts.adapters.filter((adapter) => adapter.outsideChats && adapter.outsidePage).map((adapter) => [adapter.id, adapter]));
  const listeners = new Set<(isByHand: boolean) => void>();
  const watchers = new Map<string, FSWatcher>();
  const troubles = new Map<string, string>();
  const taking = new Map<string, Promise<string>>();
  const bringing = new Map<string, Promise<void>>();
  const askedAt = new Map<string, number>();
  let asking: Promise<void> | null = null;
  let running: Promise<void> | null = null;
  let next: Promise<void> | null = null;
  let timer: NodeJS.Timeout | undefined;
  let isClosed = false;

  // ---- Finding

  /** Never two at once. What is asked for during a look is answered by one more, for the first may have passed the place already. */
  function look(): Promise<void> {
    if (!running) {
      return (running = lookOnce()
        .catch((error) => console.error('Looking for chats of the agents failed:', error))
        .finally(() => (running = null)));
    }
    return (next ??= running.then(() => {
      next = null;
      return look();
    }));
  }

  async function lookOnce(): Promise<void> {
    const began = Date.now();
    // A disk may keep time in coarser steps than we do.
    const since = Number(store.settings.get('all', seenAt) ?? 0) - 1_000;
    let isComplete = true;
    let isNew = false;
    for (const adapter of adapters.values()) {
      if (!hasFiles(adapter)) continue;
      const found = await tryAt(adapter, since);
      // The next look begins where this one did.
      if (found === null) isComplete = false;
      if (found) isNew = true;
      if (isClosed) return;
    }
    if (isComplete) store.settings.set('all', seenAt, began);
    keepWatch();
    if (isNew) tell();
  }

  const tell = (isByHand = false) => { for (const listener of listeners) listener(isByHand); };

  const hasFiles = (adapter: Adapter) => adapter.outsideFolders !== undefined;

  /** Null: it failed. The others go on, and nothing is taken for gone. */
  async function tryAt(adapter: Adapter, since: number): Promise<boolean | null> {
    try {
      const isNew = await lookAt(adapter, since);
      // That it can be read again is news too.
      return troubles.delete(adapter.id) || isNew;
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      if (troubles.get(adapter.id) !== why && !isClosed) {
        console.error(`The chats of ${adapter.label} could not be read:`, error);
        troubles.set(adapter.id, why);
        tell();
      }
      return null;
    }
  }

  /** Those that have to be started to tell their chats: one after the other, seldom, and nobody waits for them. */
  function askPrograms(): void {
    asking ??= (async () => {
      for (const adapter of adapters.values()) {
        if (hasFiles(adapter) || Date.now() - (askedAt.get(adapter.id) ?? -Infinity) < askAgainMs) continue;
        askedAt.set(adapter.id, Date.now());
        const isNew = await tryAt(adapter, 0);
        if (isClosed) return;
        if (isNew) tell();
      }
    })().finally(() => (asking = null));
  }

  async function lookAt(adapter: Adapter, since: number): Promise<boolean> {
    let isNew = false;
    let together: FoundRow[] = [];
    const told = new Set<string>();
    const keep = () => {
      if (!isClosed) store.inOne(() => {
        for (const row of together) {
          isNew = store.outside.put(row) || isNew;
          if (row.named && row.title) named(row.adapter, row.agentSession, row.title);
        }
      });
      together = [];
    };
    try {
      for await (const chat of adapter.outsideChats!(since, environment)) {
        told.add(chat.agentSession);
        together.push({ ...chat, adapter: adapter.id, title: chat.title === null ? null : plain(chat.title, 80) || null });
        if (together.length >= 50) keep();
        if (isClosed) return false;
      }
    } finally {
      // What it told before it failed is true all the same.
      keep();
    }
    for (const { agentSession, file } of isClosed ? [] : store.outside.filesOf(adapter.id)) {
      // One without a file is there as long as its agent tells of it. Without the folder it is more likely that a disk is missing than that everything was deleted.
      if (!file ? told.has(agentSession) : await stat(file).then(() => true, (error) => error.code !== 'ENOENT' || !existsSync(path.dirname(file)))) continue;
      if (isClosed) return false;
      store.outside.remove(adapter.id, agentSession);
      isNew = true;
    }
    return isNew;
  }

  function soon(): void {
    timer ??= setTimeout(() => {
      timer = undefined;
      void look();
    }, waitMs).unref();
  }

  /** A folder that does not exist yet is not made; the next look tries again. */
  function keepWatch(): void {
    for (const adapter of adapters.values()) {
      for (const folder of adapter.outsideFolders?.(environment) ?? []) {
        if (watchers.has(folder) || !existsSync(folder)) continue;
        try {
          const watcher = watch(folder, { recursive: true, persistent: false }, soon);
          watchers.set(folder, watcher);
          watcher.on('error', () => {
            watcher.close();
            watchers.delete(folder);
          });
        } catch (error) {
          console.error(`${folder} cannot be watched:`, error);
        }
      }
    }
  }

  // ---- Showing

  function rowOf(adapterId: string, id: string): { adapter: Adapter; row: OutsideRow } {
    const adapter = adapters.get(adapterId);
    const row = store.outside.get(adapterId, id);
    if (!adapter || !row) throw new Refusal(404, 'not-found', 'There is no such chat.');
    return { adapter, row };
  }

  async function openOnes(rows: OutsideRow[]): Promise<Map<string, 'open' | 'maybe'>> {
    const byAdapter = [...Map.groupBy(rows, (row) => row.adapter)].map(async ([id, some]) => {
      const found = (await adapters.get(id)?.openOutside?.(some, environment)) ?? new Map<string, 'open' | 'maybe'>();
      return [...found].map(([session, how]) => [`${id}/${session}`, how] as const);
    });
    return new Map((await Promise.all(byAdapter)).flat());
  }

  /** Where the chats of a project may lie: in its folder, or in a worktree that stands elsewhere. */
  async function placesOf(projectId: string): Promise<{ place: string; branch: string | null }[]> {
    const project = store.projects.list().find((one) => one.id === projectId);
    if (!project) throw new Refusal(404, 'not-found', 'There is no such project.');
    const real = existsSync(project.path) ? realpathSync(project.path) : project.path;
    const [main, ...others] = existsSync(real) ? await worktrees(real).catch(() => []) : [];
    const beside = main?.folder === real ? others.map(({ folder, branch }) => ({ place: folder, branch })) : [];
    return [...beside, { place: real, branch: null }, { place: project.path, branch: null }];
  }

  const skippedNow = (): string[] => {
    const skip = store.settings.get('all', skippedFolders);
    return Array.isArray(skip) ? skip.filter((folder) => typeof folder === 'string') : [];
  };
  /** An agent may have written down either name of a folder that is reached through a link. */
  const placesOfFolder = (folder: string) => (existsSync(folder) ? [...new Set([folder, realpathSync(folder)])] : [folder]);

  function skipped(): { folder: string; chats: number }[] {
    const rows = store.outside.list().filter(({ adapter, agentSession, changedAt }) => adapters.has(adapter) && !isForgotten(adapter, agentSession, changedAt));
    return skippedNow().map((folder) => {
      const places = placesOfFolder(folder);
      return { folder, chats: rows.filter((row) => places.some((place) => isIn(row.folder, place))).length };
    });
  }

  function skip(given: string, on: boolean): void {
    const folder = path.resolve(given.replace(/^~(?=$|[\\/])/, homedir()));
    if (!on && !skippedNow().includes(folder)) throw new Refusal(404, 'not-found', 'This folder is not left out.');
    if (on && !path.isAbsolute(given) && !given.startsWith('~')) throw new Refusal(400, 'not-understood', 'Give the whole path of the folder.');
    if (on && path.dirname(folder) === folder) throw new Refusal(400, 'cannot', 'That would leave out every chat.');
    store.settings.set('all', skippedFolders, [...skippedNow().filter((one) => one !== folder), ...(on ? [folder] : [])].sort());
    tell(true);
  }

  /** Those that are known now and that somebody wants to see. */
  function shown(): OutsideRow[] {
    const leftOut = skippedNow().flatMap(placesOfFolder);
    return store.outside.list().filter(({ adapter, agentSession, folder, changedAt }) => adapters.has(adapter) && !isForgotten(adapter, agentSession, changedAt) && !leftOut.some((place) => isIn(folder, place)));
  }

  /** What the disk has not told by itself is found now, but nobody waits for the first look of all. */
  async function list(projectId?: string): Promise<OutsideLine[]> {
    askPrograms();
    const looked = look();
    if (store.settings.get('all', seenAt) !== null) await looked;
    const places = projectId === undefined ? null : await placesOf(projectId);
    /** Projects within this one have their chats for themselves. */
    const inner = places ? store.projects.list().filter(({ id, path: other }) => id !== projectId && places.some(({ place }) => other !== place && isIn(other, place))) : [];
    const rows = shown().filter(({ folder }) => !places || (places.some(({ place }) => isIn(folder, place)) && !inner.some((other) => isIn(folder, other.path))));
    const open = await openOnes(rows);
    return rows.map(({ adapter, agentSession: id, title, ownTitle, folder, createdAt, changedAt }) => ({
      adapter, id, title: ownTitle ?? title, folder, missing: !existsSync(folder), branch: places?.find(({ place }) => isIn(folder, place))?.branch ?? null,
      createdAt, changedAt, open: open.get(`${adapter}/${id}`) ?? null,
    }));
  }

  /** The rows that stand before this place of the file, or the last ones: the same rows as in a chat of ours, and kept nowhere. */
  async function page(adapterId: string, id: string, before: number | null): Promise<Page> {
    const { adapter, row } = rowOf(adapterId, id);
    // To read it its program opens it, and must not take it out of the hands of another window.
    if (!hasFiles(adapter)) await refuseIfOpen(row, true);
    const read = await unlessGone(adapter.outsidePage!(asFound(row), before)).catch((error) => {
      // What an agent says of it is for the person; what went wrong with us is not.
      throw typeof error.code === 'string' && !error.errno ? new Refusal(409, error.code, error.message) : error;
    });
    if (!read) throw new Refusal(404, 'gone', 'The file of this chat is gone.');
    const { from } = read;
    // Looking at a chat writes nothing.
    const events = read.events.map((one) => withPictures(one, () => null));
    /** Where each row begins. A row has the same place each time the file is read, however long the file has grown. */
    const places = new Map<string, number>();
    for (const { event, place } of events) {
      const rowId = 'itemId' in event ? event.itemId : 'turnId' in event ? event.turnId : undefined;
      if (rowId !== undefined && !places.has(rowId)) places.set(rowId, place);
    }
    return folding((scratch, fold) => {
      fold(events);
      let last = -1;
      const items = scratch.olderRows('c', Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 1).items.map((item): Item => {
        // A line is longer than the number of rows it makes, so two of them never get one place.
        last = Math.max(last + 1, places.get(item.itemId) ?? 0);
        return { ...item, firstSeq: last, lastSeq: last };
      });
      return { items, epoch: 0, more: from > 0 };
    });
  }

  // ---- Taking over

  /** Two programs that write into one chat tear it in two, and neither knows of it. */
  async function refuseIfOpen(row: OutsideRow, anyway = false): Promise<void> {
    const open = (await openOnes([row])).get(`${row.adapter}/${row.agentSession}`);
    const name = all.get(row.adapter)!.label;
    if (open === 'open') throw new Refusal(409, 'open-elsewhere', `This chat is open in ${name} on the computer. Close it there first.`);
    if (open === 'maybe' && !anyway) throw new Refusal(409, 'maybe-open', `This chat changed within the last minutes and may still be open in ${name} on the computer.`);
  }

  async function takeOnce({ adapter: adapterId, id, chatId, projectId, options, anyway }: TakeOver): Promise<string> {
    const owner = store.outside.ownerOf(adapterId, id);
    if (owner) return owner;
    const { adapter, row } = rowOf(adapterId, id);
    // The agents look for a chat in the folder it was begun in.
    if (!existsSync(row.folder)) throw new Refusal(409, 'no-folder', `The folder of this chat is gone: ${row.folder}`);
    return reading(chatId, adapter, row, anyway, (course) => {
      const title = (row.ownTitle ?? row.title ?? path.basename(row.folder)).replaceAll('`', '');
      const { folder, createdAt, changedAt, agentSession } = row;
      // shortcut: all rows are written in one go, which held the core for 0.2 s with a chat of 400 MB. In parts if they get much longer.
      store.inOne(() => {
        // Its session lies with the person's own sign-in, whichever account new chats take.
        store.outside.takeIn({ id: chatId, projectId, title, adapter: row.adapter, options: { ...options, account: undefined }, folder, createdAt, changedAt, agentSession }, course);
        brought(chatId);
      });
      // It stands among ours now.
      tell(true);
      return chatId;
    });
  }

  /** Reads the whole course, and refuses where somebody goes on with the chat over there meanwhile. */
  async function reading<T>(chatId: string, adapter: Adapter, row: OutsideRow, anyway: boolean | undefined, use: (course: Course) => T): Promise<T> {
    await refuseIfOpen(row, anyway);
    // Without a file only its agent can tell it.
    const look = async () => (row.file ? await unlessGone(stat(row.file)) : { size: 0, mtimeMs: 0 });
    const before = await look();
    if (!before) throw new Refusal(404, 'gone', 'The file of this chat is gone.');

    return folding(async (scratch, fold) => {
      let together: OutsideEvent[] = [];
      for await (const event of adapter.readOutside!(asFound(row))) {
        if (together.push(withPictures(event, keepFor(chatId))) < 500) continue;
        fold(together);
        together = [];
      }
      fold(together);
      const after = await look();
      if (after?.size !== before.size || after.mtimeMs !== before.mtimeMs) {
        throw new Refusal(409, 'open-elsewhere', `Somebody is writing in this chat in ${adapter.label} on the computer.`);
      }
      await refuseIfOpen(row, anyway);
      const { seq, model, context } = scratch.chats.get('c')!;
      return use({ seq, model, context, rows: rowsOf(scratch), readTo: before.size });
    });
  }

  /** One that is too large, or is no picture, is only named. */
  const keepFor = (chatId: string): KeepPicture => ({ name, mime, path: address }) => {
    const data = Buffer.from(address.slice(address.indexOf(',') + 1), 'base64');
    const kind = kindOf(data);
    return kind && data.length <= mostAttached.bytes ? files.keep(chatId, { name, mime: kind.mime }, data, true) : null;
  };

  // ---- Chats of ours that came with their session alone

  /** Reads one session of a chat of ours. */
  async function readPart<T>(chatId: string, { adapter: id, agentSession }: { adapter: string; agentSession: string }, use: (course: Course, row: OutsideRow) => T): Promise<T> {
    const { folder, createdAt, changedAt } = store.chats.get(chatId)!;
    const adapter = all.get(id);
    if (!adapter?.readOutside) throw new Refusal(409, 'cannot', `${adapter?.label ?? id} does not show the past of a chat.`);
    // By its id and not in the list, which leaves out what a program began. The person has this one.
    const found = await adapter.outsideChat?.(agentSession, environment);
    if (found === null) throw new Refusal(404, 'gone', 'The file of this chat is gone.');
    const row = { ownTitle: null, readTo: null, adapter: id, ...(found ?? { agentSession, folder, title: null, named: false, file: '', size: 0, createdAt, changedAt }) };
    return reading(chatId, adapter, row, true, (course) => use(course, row));
  }

  async function bringOnce(chatId: string): Promise<void> {
    const its = store.outside.partsOf(chatId);
    const now = its.at(-1)!;
    const fill = (course: Course, row: OutsideRow) => store.inOne(() => {
      if (!store.outside.fillIn(chatId, now.agentSession, course)) return;
      // From here on only what comes behind this place is news (`goes-on.ts`).
      if (row.file) store.outside.readUpTo(asFound(row), course.readTo);
      brought(chatId);
    });
    if (its.length === 1) return readPart(chatId, now, fill);

    // shortcut: the rows of all parts are held at once, which one session never is. Such a chat has a few hundred of them; more would be merged in the store.
    const why = new Map<Part, string>();
    const earlier: Part[] = [];
    for (const one of its.slice(0, -1)) {
      const part: Part = await readPart(chatId, one, ({ rows }) => ({ ...one, rows: inTheirOrder(rows) })).catch((error) => {
        // The disk, or somebody who writes in it just now: that may be over the next time. The others are not kept away by the rest.
        if (!error.code || /^E[A-Z]+$/.test(error.code) || error.code === 'open-elsewhere') throw error;
        const lacking: Part = { ...one, rows: null };
        why.set(lacking, saidFor(language())(error.message));
        return lacking;
      });
      earlier.push(part);
    }
    const say = wordsIn(language());
    const label = (part: Part) => all.get(part.adapter)?.label ?? part.adapter;
    await readPart(chatId, now, (course, row) => {
      const rows = weave([...earlier, { ...now, rows: inTheirOrder(course.rows) }], now.adapter, ({ part, before }) =>
        part.rows === null ? say('chat.partLacks', { agent: label(part), why: why.get(part)! })
          : before && before.adapter !== part.adapter ? say('chat.agentCame', { agent: label(part), before: label(before) }) : say('chat.newSession', { agent: label(part) }));
      store.inOne(() => {
        fill({ ...course, rows, seq: rows.length }, row);
        const came = rows.findLast((one) => one.itemId.startsWith('part/') && one.itemId.endsWith(`/${now.agentSession}`));
        if (came) cameWith(store, chatId, came.itemId);
      });
    });
  }

  return {
    look(): Promise<void> {
      askPrograms();
      return look();
    },
    list,
    /** The agents whose chats could not be read when they were last looked for. */
    troubles: (): OutsideTrouble[] => [...troubles].map(([id, why]) => ({ adapter: id, label: all.get(id)!.label, why })),
    /** The folders that are left out, each with the number of chats it hides. */
    skipped,
    skip,
    page,
    /** Takes the chat over and gives back the id of the chat of ours. It goes on with `StartInput.resume` of its `agentSession`. Asked twice, it is done once. */
    takeOver(order: TakeOver): Promise<string> {
      const key = `${order.adapter}/${order.id}`;
      const known = taking.get(key);
      if (known) return known;
      const work = takeOnce(order).finally(() => taking.delete(key));
      taking.set(key, work);
      return work;
    },
    /**
     * To be called before anybody reads the rows of a chat of ours: one that came with its sessions alone (`store/outside.ts`, `partsOf`) gets them
     * now, once. Throws where that cannot be; the chat then goes on waiting.
     */
    async bring(chatId: string): Promise<void> {
      if (store.outside.waitsFor(chatId) === null) return;
      const work = bringing.get(chatId) ?? bringOnce(chatId).finally(() => bringing.delete(chatId));
      bringing.set(chatId, work);
      return work;
    },
    /** What somebody did with a chat of ours in the agent's own program (`goes-on.ts`). */
    lookThere: goesOn.look,
    /** A name given here stays, whatever the agent writes later; null gives the agent's back. */
    name(adapterId: string, id: string, title: string | null): void {
      rowOf(adapterId, id);
      store.outside.name(adapterId, id, title === null ? null : plain(title, 80) || null);
      tell(true);
    },
    /**
     * Whether a chat that was taken over is open in the agent's own program again. To be asked when no runner of ours lives with it, after
     * our hold on the chat and before anything is sent.
     */
    async isOpenElsewhere(adapterId: string, id: string): Promise<boolean> {
      const row = store.outside.get(adapterId, id);
      return row !== null && (await openOnes([row])).get(`${adapterId}/${id}`) === 'open';
    },
    /** Those somebody has open over there, perhaps too, as `<adapter>/<id>`; also of folders that are left out. */
    openNow: async (): Promise<Set<string>> => new Set((await openOnes(store.outside.list())).keys()),
    /** Called when the list has changed; `isByHand`: by what a person just did, who waits to see it. Gives back what takes the listener off again. */
    onChange(listener: (isByHand: boolean) => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    close(): void {
      isClosed = true;
      clearTimeout(timer);
      for (const watcher of watchers.values()) watcher.close();
      watchers.clear();
    },
  };
}

const asFound = ({ ownTitle, readTo, ...found }: OutsideRow) => found;

type KeepPicture = (picture: Attachment) => Attachment | null;
/** Pictures that stand in the agent's own file (`adapters/pictures.ts`, `inline`) get a file of ours, or are named where they stood. */
function withPictures(one: OutsideEvent, keep: KeepPicture): OutsideEvent {
  const { event } = one;
  if (event.type !== 'words' || !event.files?.some((file) => file.path.startsWith('data:'))) return one;
  const { files: given, ...words } = event;
  const kept = given.map((file) => (file.path.startsWith('data:') ? (keep(file) ?? `[${file.mime}]`) : file));
  const full = [words.full, ...kept.filter((file) => typeof file === 'string')].filter(Boolean).join('\n');
  return { ...one, event: { ...words, full, files: kept.filter((file) => typeof file !== 'string') } };
}

/** Rows are made of events in one place only, `store/fold.ts`. So a chat that is not ours is folded there too, in a store that is gone afterwards. */
export function folding<T>(work: (scratch: Store, fold: (events: OutsideEvent[]) => void) => T): T {
  const scratch = openStore('');
  let seq = 0;
  const close = () => scratch.close();
  let result: T;
  try {
    scratch.projects.add({ id: 'p', name: '', path: '/', missing: false });
    scratch.chats.add({ id: 'c', projectId: 'p', title: '', adapter: '', options: { model: null, effort: null, permission: 'ask', fast: false }, folder: '/', createdAt: 0 });
    result = work(scratch, (events) => void scratch.foldEvents('c', 0, events.map(({ at, event }) => ({ seq: ++seq, at, event }))));
  } catch (error) {
    close();
    throw error;
  }
  if (result instanceof Promise) return result.finally(close) as T;
  close();
  return result;
}

const inTheirOrder = (rows: Iterable<Item>): Item[] => [...rows].sort((a, b) => a.firstSeq - b.firstSeq);

function* rowsOf(scratch: Store): Generator<Item> {
  for (let before = Number.MAX_SAFE_INTEGER, more = true; more; ) {
    const page = scratch.olderRows('c', before, 500);
    yield* page.items;
    ({ more } = page);
    before = page.items[0]?.firstSeq ?? 0;
  }
}
