import { spawn, type ChildProcess } from 'node:child_process';
import { availableParallelism, constants, loadavg, setPriority } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setImmediate as breathe } from 'node:timers/promises';

import type { Adapter } from '../adapters/contract.ts';
import type { ReadSoFar } from '../protocol/outside.ts';
import { skippedFolders } from './chats/outside.ts';
import { startOf } from './programs.ts';
import type { Order, Said } from './reader.ts';
import type { Store } from './store/open.ts';
import type { OutsideRow } from './store/outside.ts';
import { mostLetters, type Session } from './store/outside-words.ts';

const minute = 60_000;
/** One that is being written over there is read when it has come to rest. */
const restsAfter = 5 * minute;
/** What could not be read may be mended by the next version, or by a disk that is there again. */
const triesAgain = 24 * 60 * minute;
/** A larger file is left out. */
const mostBytes = 1_000_000_000;

/** Of the chats that are not ours those a person sees in the list. */
export function shownOutside({ settings, outside, deleted }: Pick<Store, 'settings' | 'outside' | 'deleted'>): OutsideRow[] {
  const skip = settings.get('all', skippedFolders);
  const leftOut = Array.isArray(skip) ? skip.filter((one) => typeof one === 'string') : [];
  const isIn = (folder: string, place: string) => folder === place || folder.startsWith(place + path.sep);
  return outside.list().filter(({ adapter, agentSession, folder, changedAt }) => !deleted.isForgotten(adapter, agentSession, changedAt) && !leftOut.some((place) => isIn(folder, place)));
}

export type OutsideWords = ReturnType<typeof outsideWordsOn>;

/**
 * Reads what was said in chats from outside into the search, and what they used into the numbers: in the background, one chat at a time, the last changed first, by a program of the lowest rank,
 * and only while the computer has something to spare. What is read is written down, so a core that ends in the middle goes on there.
 */
export function outsideWordsOn({ store, adapters, environment, now, zone, onChange, isTight = () => false, isBusy = () => loadavg()[0]! > 1.5 * availableParallelism(), waitMs = 30_000 }: {
  store: Store;
  adapters: Adapter[];
  environment: NodeJS.ProcessEnv;
  now(): number;
  /** Where the person's days begin and end. */
  zone(): string;
  /** Whether others have more than enough to do. Below that the lowest rank of the reader is what lets them go first. */
  isBusy?(): boolean;
  /** The disk has hardly room left: what is read would take some of it. */
  isTight?(): boolean;
  /** Another list of chats from outside. */
  onChange(listener: () => void): () => void;
  waitMs?: number;
}) {
  const { outsideWords: words } = store;
  /** Whose past stands in files. To start an agent only to read it would be more than anybody asked for. */
  const readable = new Set(adapters.filter((one) => one.readOutside && ((one.outsidePage && one.outsideFolders) || one.readsPastInFiles)).map(({ id }) => id));
  const of = (adapter: string) => adapters.find(({ id }) => id === adapter)!;
  let child: ChildProcess | null = null;
  let isClosed = false;
  let wake = () => {};
  let running: Promise<void> | null = null;

  const all = (): Session[] => [...words.waiting(), ...shownOutside(store).map((row) => ({ ...row, chatId: null, since: 0 }))].sort((a, b) => b.changedAt - a.changedAt);
  const keyOf = ({ adapter, agentSession }: Pick<Session, 'adapter' | 'agentSession'>) => `${adapter}/${agentSession}`;
  /** One whose agent keeps files but whose file cannot be found is not to be read now. */
  const canRead = ({ adapter, file, size }: Session) => readable.has(adapter) && size <= mostBytes && (file !== '' || of(adapter).outsideChat !== undefined || of(adapter).readsPastInFiles === true);

  function next(): Session | 'rests' | null {
    if (words.letters() >= mostLetters.all) return null;
    const read = words.read();
    let rests = false;
    for (const one of all()) {
      const known = read.get(keyOf(one));
      if (!canRead(one) || (known && known.size === one.size && (known.state === 'read' || now() - known.at < triesAgain))) continue;
      if (now() - one.changedAt < restsAfter) rests = true;
      else return one;
    }
    return rests ? 'rests' : null;
  }

  function reader(): ChildProcess {
    // One that has just ended may not have said so yet, and would never answer.
    if (child && !child.stdout!.readableEnded) return child;
    const { node, file } = startOf('core/reader');
    const made = spawn(node, [file], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    made.on('error', () => {});
    made.stdin!.on('error', () => {});
    made.once('close', () => { if (child === made) child = null; });
    try {
      if (made.pid) setPriority(made.pid, constants.priority.PRIORITY_LOW);
    } catch {
      // Then it works beside all others.
    }
    return (child = made);
  }

  async function read({ adapter, agentSession, folder, file, size, createdAt, changedAt, since }: Session): Promise<void> {
    // The list leaves out what a program began; a chat of ours can be one of those.
    const found = file === '' ? await of(adapter).outsideChat?.(agentSession, environment).catch(() => null) : undefined;
    if (isClosed) return;
    if (found === null || (found && found.size > mostBytes)) return words.done(adapter, agentSession, size, 'failed', now());
    const program = reader();
    const order: Order = { adapter, chat: found ?? { agentSession, folder, title: null, named: false, file, size, createdAt, changedAt }, most: { chat: mostLetters.chat, words: mostLetters.words }, zone: zone(), since };
    words.begin(adapter, agentSession);
    const lines = createInterface(program.stdout!);
    program.stdin!.write(`${JSON.stringify(order)}\n`);
    let state: 'read' | 'failed' = 'failed';
    try {
      for await (const line of lines) {
        const said = JSON.parse(line) as Said;
        if (isClosed) return;
        if ('rows' in said) words.add(adapter, agentSession, said.rows);
        if ('used' in said) words.addUsed(adapter, agentSession, said.used);
        // Lines that have come already would follow each other without a pause, and everybody else would wait.
        await breathe();
        if (isClosed) return;
        if ('done' in said) state = 'read';
        if ('done' in said || 'failed' in said) break;
      }
    } finally {
      lines.close();
    }
    if (!isClosed) words.done(adapter, agentSession, size, state, now());
  }

  const pause = (ms: number | null) => new Promise<void>((resolve) => {
    const timer = ms === null ? undefined : setTimeout(resolve, ms).unref();
    wake = () => { clearTimeout(timer); resolve(); };
  });

  async function run(): Promise<void> {
    while (!isClosed) {
      const one = isBusy() || isTight() ? 'rests' : next();
      if (one !== null && one !== 'rests') {
        await read(one);
        continue;
      }
      // Nothing to do for now: no program waits for that.
      child?.stdin!.end();
      child = null;
      await pause(one === null ? null : waitMs);
    }
  }

  const off = onChange(() => wake());
  return {
    begin(): void {
      running ??= run().catch((error) => console.error('What was said in chats from outside could not be read for the search:', error));
    },
    /** `isOurs`: only of the chats that stand in our own list. */
    soFar(isOurs = false): ReadSoFar {
      const read = words.read();
      const sessions = isOurs ? words.waiting() : all();
      const isFull = words.letters() >= mostLetters.all;
      let [done, left] = [0, 0];
      const untold = new Map<string, number>();
      for (const one of sessions) {
        const known = read.get(keyOf(one));
        // Of one that has grown since, what was read of it is found meanwhile.
        if (known?.state === 'read') done++;
        else if (known || !canRead(one) || isFull) left++;
        if (known?.state !== 'read' && !readable.has(one.adapter)) untold.set(one.adapter, (untold.get(one.adapter) ?? 0) + 1);
      }
      return {
        read: done, all: sessions.length, left, agents: [...untold].map(([adapter, count]) => ({ label: of(adapter)?.label ?? adapter, count })),
        waits: done + left < sessions.length && (isBusy() || isTight()),
      };
    },
    async close(): Promise<void> {
      isClosed = true;
      off();
      wake();
      child?.kill('SIGKILL');
      await running;
    },
  };
}
