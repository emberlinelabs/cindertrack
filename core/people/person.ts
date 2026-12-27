import { fork, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, existsSync, openSync, statSync } from 'node:fs';
import { Agent, type ServerResponse } from 'node:http';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { z } from 'zod';
import { processesBelow, signal } from '../../adapters/processes.ts';
import type { Way } from '../machines/ask.ts';
import { livingIn } from '../living.ts';
import { startOf } from '../programs.ts';
import { environmentOf, furnish, leaveOut, placesOf } from './home.ts';
import type { FromGuest, Guest, Stand, ToGuest } from './guest.ts';

/** What the owner's core keeps of a person. */
export const KeptSchema = z.object({
  id: z.string(), name: z.string(), since: z.number(),
  terminal: z.boolean(), asks: z.boolean(),
  /** Folders of the owner's projects. */
  shared: z.array(z.string()),
  devices: z.number(),
  /** When their core has to be there by itself. In the past: it was there when somebody last looked. Null: once a device of theirs comes. */
  wakeAt: z.number().nullable(),
  /** Taken off; only the folder is left. */
  offAt: z.number().nullable(),
});
export type Kept = z.infer<typeof KeptSchema>;

export interface PersonPorts {
  /** The owner's own. */
  environment: NodeJS.ProcessEnv;
  /** Whose computer this is. */
  of: string;
  port: number;
  addresses: string[];
  phone(): string | null;
  /** So long without a device and without work, and a core ends. */
  restMs?: number;
  /** Never throws: what cannot be written down now is written later. */
  changed(): void;
  /** They made a code. */
  code(id: string, name: string, until: number): void;
}
export type PersonCore = ReturnType<typeof createPerson>;

const minute = 60_000;
const waits = [1, 2, 5, 10, 30, 60].map((seconds) => seconds * 1000);
/** A core that stood for so long did not fail to start. */
const stoodFor = minute;
const startWithin = 30_000;
const endWithin = 15_000;
const mostLog = 1024 * 1024;
/** The longest a timer can wait. */
const longest = 2 ** 31 - 1;

/** One invited person: their core is started when somebody or something needs it, again when it falls, and ended when nothing does. */
export function createPerson(kept: Kept, folder: string, ports: PersonPorts) {
  const { restMs = 10 * minute } = ports;
  const places = placesOf(folder);
  /** What of theirs passes through here now. */
  const held = new Set<ServerResponse | Duplex>();
  let child: ChildProcess | null = null;
  let up: Promise<Way> | null = null;
  let ending: Promise<void> | null = null;
  let stand: Stand | null = null;
  let tries = 0;
  let lastAt = Date.now();
  let isClosed = false;
  let timer: NodeJS.Timeout | undefined;
  let count = 0;
  const asked = new Map<number, (code: string | null) => void>();
  const nobodyAnswers = () => {
    for (const answer of asked.values()) answer(null);
    asked.clear();
  };

  const tell = (word: ToGuest) => void (child?.connected && child.send(word));
  const tellNow = () => tell({ do: 'now', phone: ports.phone(), shared: kept.shared });
  const change = (part: Partial<Kept>) => {
    Object.assign(kept, part);
    ports.changed();
  };

  function hear(word: FromGuest): void {
    if (word.say === 'code') return ports.code(kept.id, word.name, word.until);
    if (word.say === 'done') return void (asked.get(word.n)?.(word.code), asked.delete(word.n));
    if (word.say !== 'stand') return;
    const before = stand;
    stand = word.stand;
    if (!before || before.working !== stand.working || before.holds !== stand.holds || kept.devices !== stand.devices) change({ devices: stand.devices });
  }

  function openLog(): number {
    const file = path.join(places.data, 'log');
    return openSync(file, existsSync(file) && statSync(file).size > mostLog ? 'w' : 'a', 0o600);
  }

  async function start(): Promise<Way> {
    // The one before it still has the folder.
    await ending;
    if (isClosed || kept.offAt !== null) throw new Error(`${kept.name} has no CinderTrack here now.`);
    const { node, file } = startOf('core/main');
    furnish(folder, kept.name, ports.environment);
    const guest: Guest = { id: kept.id, name: kept.name, of: ports.of, port: ports.port, addresses: ports.addresses, door: places.door, work: places.work, terminal: kept.terminal, asks: kept.asks };
    const log = openLog();
    const mine = fork(file, [], {
      execPath: node,
      cwd: places.work,
      env: { ...environmentOf(ports.environment, folder), CINDERTRACK_HOME: places.data, CINDERTRACK_GUEST: JSON.stringify(guest) },
      execArgv: ['--optimize-for-size'],
      // Ctrl+C in the owner's window reaches this process alone, which then ends the others in good order.
      detached: true,
      stdio: ['ignore', log, log, 'ipc'],
    });
    closeSync(log);
    child = mine;
    // A word to a core that is just going fails beside the call, and may do so more than once.
    mine.on('error', (error) => console.error(`The CinderTrack of ${kept.name}:`, error.message));
    const startedAt = Date.now();
    const gone = once(mine, 'exit').catch(() => {}).then(() => {
      if (child !== mine) return;
      [child, up, stand] = [null, null, null];
      nobodyAnswers();
      if (Date.now() - startedAt > stoodFor) tries = 0;
      arm(waits[Math.min(tries++, waits.length - 1)]!);
      ports.changed();
    });
    // Before it can say anything: it is known from now on that it has to be there.
    change({ wakeAt: 0 });
    const ready = new Promise<void>((resolve) => mine.on('message', (word: FromGuest) => (word.say === 'ready' ? resolve() : hear(word))));
    tellNow();
    const late = setTimeout(() => signal(mine.pid!, 'SIGKILL'), startWithin);
    const isReady = await Promise.race([ready.then(() => true), gone.then(() => false)]);
    clearTimeout(late);
    if (!isReady) throw new Error(`The CinderTrack of ${kept.name} did not start. ${path.join(places.data, 'log')} says why.`);
    lastAt = Date.now();
    arm();
    return { socketPath: places.door, agent: new Agent({ keepAlive: true, maxSockets: 256 }) };
  }

  /** Its core, started if it is not there. */
  function get(): Promise<Way> {
    if (isClosed || kept.offAt !== null) return Promise.reject(new Error(`${kept.name} has no CinderTrack here now.`));
    lastAt = Date.now();
    if (up) return up;
    const mine = start();
    up = mine;
    mine.catch((error) => {
      console.error(String((error as Error).message));
      if (up === mine) up = null;
    });
    return mine;
  }

  /** Looks again after a while: whether to start it, or to let it rest. */
  function arm(soon = 0): void {
    clearTimeout(timer);
    if (isClosed || kept.offAt !== null) return;
    if (child) {
      // Where it fell meanwhile, that is seen to elsewhere.
      timer = setTimeout(() => void rest().catch(() => {}), Math.max(restMs / 10, 20)).unref();
      return;
    }
    if (kept.wakeAt === null) return;
    const wait = Math.max(kept.wakeAt - Date.now(), soon, 0);
    timer = setTimeout(() => (wait > longest ? arm() : void get().catch(() => {})), Math.min(wait, longest)).unref();
  }

  /** Its word on something, with what it has to say by then heard before. */
  function askIt(what: 'code' | 'stand'): Promise<string> {
    const n = ++count;
    tell({ do: what, n });
    return new Promise((resolve, reject) => asked.set(n, (code) => (code === null ? reject(new Error(`The CinderTrack of ${kept.name} ended.`)) : resolve(code))));
  }

  async function rest(): Promise<void> {
    // Not all it has to do comes with a change it tells of.
    await askIt('stand');
    const isWanted = held.size > 0 || !stand || stand.needs || Date.now() - lastAt < restMs || (stand.wakeAt !== null && stand.wakeAt - Date.now() < restMs);
    if (isWanted) return arm();
    const { wakeAt } = stand!;
    await end();
    // Somebody may have come meanwhile.
    if (up) return;
    change({ wakeAt });
    arm();
  }

  /** In good order; its agents and shells go on. */
  async function end(): Promise<void> {
    const mine = child;
    if (!mine) return;
    [child, up, stand] = [null, null, null];
    nobodyAnswers();
    // Not `events.once`, which gives up at an `error`, such as of a word that did not reach it.
    const gone = new Promise<void>((resolve) => mine.once('exit', () => resolve()));
    if (mine.connected) mine.send({ do: 'end' } satisfies ToGuest, () => {});
    const late = setTimeout(() => signal(mine.pid!, 'SIGKILL'), endWithin);
    ending = gone.then(() => {
      clearTimeout(late);
      ending = null;
    });
    await ending;
  }

  return {
    kept,
    tellNow,
    up: get,
    /** At the start of the owner's core: those who had something at work, or whose time has come meanwhile, are started. */
    begin: () => arm(),
    /** Passes through here, and is cut off when the person is taken off. Gives back what lets go of it. */
    hold(one: ServerResponse | Duplex): () => void {
      held.add(one);
      return () => {
        held.delete(one);
        lastAt = Date.now();
      };
    },
    working: () => stand?.working ?? 0,
    holds: () => stand?.holds ?? 0,
    /** Hears at once how many devices they have now. */
    look: () => void askIt('stand').catch(() => {}),
    /** One more way in, for a device of theirs. */
    async code(): Promise<string> {
      await get();
      return askIt('code');
    },
    change(part: Partial<Pick<Kept, 'name' | 'shared'>>): void {
      for (const one of part.shared ?? []) leaveOut(folder, one);
      change(part);
      tellNow();
    },
    /** At once: nothing of theirs is asked, for it may not answer, and nothing is written before they are out. The folder stays. Gives back why some of theirs may still run. */
    async takeOff(): Promise<Error | null> {
      Object.assign(kept, { offAt: kept.offAt ?? Date.now(), wakeAt: null, devices: 0 });
      clearTimeout(timer);
      for (const one of held) one.destroy();
      const mine = child;
      [child, up, stand] = [null, null, null];
      nobodyAnswers();
      if (mine && mine.exitCode === null && mine.signalCode === null) {
        const gone = once(mine, 'exit').catch(() => {});
        for (const pid of [...processesBelow(mine.pid!), mine.pid!]) signal(pid, 'SIGKILL');
        await gone;
      }
      // Their agents and shells are no children of it.
      try {
        for (const { pid } of livingIn(places.data)) for (const one of [...processesBelow(pid), pid]) signal(one, 'SIGKILL');
        return null;
      } catch (error) {
        return error as Error;
      }
    },
    async close(): Promise<void> {
      isClosed = true;
      clearTimeout(timer);
      await ending;
      await end();
    },
  };
}
