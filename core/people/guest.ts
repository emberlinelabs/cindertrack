import { z } from 'zod';
import { reasonsOf } from '../awake.ts';
import { standingOf } from '../command/standing.ts';
import type { Core } from '../core.ts';
import type { createDoor } from '../door.ts';
import type { Shells } from '../shells/shells.ts';

/** The end of an invited person's core at which it speaks with the owner's: over the channel between a process and its child, and never of what is in it. */

/** So long until it is looked again for a shared folder that was missing. */
const looksAgain = 10_000;

/** In `CINDERTRACK_GUEST`, for a core that is to be one of these. */
const GuestSchema = z.object({
  id: z.string(),
  /** As the owner calls them. */
  name: z.string().default(''),
  /** Whose computer this is. */
  of: z.string(),
  /** Of the owner's door. */
  port: z.number(),
  addresses: z.array(z.string()),
  /** Where this core listens. */
  door: z.string(),
  work: z.string(),
  terminal: z.boolean(), asks: z.boolean(),
});
export type Guest = z.infer<typeof GuestSchema>;

/** What the owner's core says. `now` comes first of all, and again whenever something in it is another one. */
export type ToGuest = { do: 'now'; phone: string | null; shared: string[] } | { do: 'code' | 'stand'; n: number } | { do: 'end' };
/** `needs`: something is at work or on its way that a core has to be there for. `wakeAt`: when it has to be there again by itself. */
export interface Stand {
  devices: number;
  working: number;
  /** Of what keeps the computer awake. */
  holds: number;
  needs: boolean;
  wakeAt: number | null;
}
export type FromGuest = { say: 'ready' } | { say: 'stand'; stand: Stand } | { say: 'code'; name: string; until: number } | { say: 'done'; n: number; code: string };

/** Null: this is the owner's core. Nothing that is started from here is to take itself for one of these. */
export function guestIn(env: NodeJS.ProcessEnv): Guest | null {
  const given = env.CINDERTRACK_GUEST;
  delete env.CINDERTRACK_GUEST;
  if (!given) return null;
  delete env.CINDERTRACK_HOME;
  return GuestSchema.parse(JSON.parse(given));
}

const say = (word: FromGuest) => void (process.connected && process.send!(word));
export const toldCode = (name: string, until: number): void => say({ say: 'code', name, until });

/** What holds for this person now, from the owner. It is there before the core begins. */
export async function heardFirst(): Promise<{ phone: string | null; shared: string[] }> {
  const now = { phone: null as string | null, shared: [] as string[] };
  await new Promise<void>((resolve) => process.on('message', (word: ToGuest) => {
    if (word.do !== 'now') return;
    Object.assign(now, word);
    resolve();
  }));
  return now;
}

/** From here on both know of each other. Without the owner's core this one has no door, so it goes too, and the runners stay. */
export function standBeside({ core, door, shells, shared, isMine, end }: {
  core: Core;
  door: ReturnType<typeof createDoor>;
  shells: Pick<Shells, 'list' | 'close'>;
  /** Projects the owner gives them, as it is now. */
  shared(): string[];
  isMine(folder: string): boolean;
  end(): void;
}): void {
  const { store, services } = core;

  function stand(): Stand {
    const { chats, rings, runs } = reasonsOf(store);
    const working = standingOf(store, { address: '', home: '' }).working.length;
    const holds = chats.length + rings + runs.length;
    // GitHub is asked every few minutes. A call from outside comes through the owner's door and starts this core by itself.
    const waits = store.schedules.list().some(({ isOn, begins }) => isOn && begins.kind === 'github');
    const ofKeys = store.goals.list().some((goal) => goal.endedAt === null && (store.settings.get(goal.id, 'byKey') !== null || goal.state === 'landing'));
    const alarms = [store.schedules.nextAt(), store.chats.nextAlarm(), store.outbox.nextLater()].filter((at) => at !== null);
    return {
      devices: store.devices.list().length, working, holds,
      needs: working + holds > 0 || waits || ofKeys || services.isFetching(),
      wakeAt: alarms.length > 0 ? Math.min(...alarms) : null,
    };
  }
  let before = '';
  const tell = () => {
    const now = stand();
    if (JSON.stringify(now) === before) return;
    before = JSON.stringify(now);
    say({ say: 'stand', stand: now });
  };
  let soon: NodeJS.Timeout | undefined;
  store.onChange(() => void (soon ??= setTimeout(() => ((soon = undefined), tell()), 200).unref()));
  setInterval(tell, 5_000).unref();

  /** Each by itself: what cannot be done of one thing keeps nothing else from being done. */
  const attempt = async (inWords: string, work: () => unknown): Promise<void> => {
    try {
      await work();
    } catch (error) {
      console.error(inWords, error);
    }
  };
  /** What the owner took back goes, and with it whatever works there. */
  async function giveBack(): Promise<void> {
    const off = store.shown.off();
    for (const { id, path } of store.projects.list()) {
      if (off.includes(id) || isMine(path)) continue;
      await attempt('What the owner took back could not be taken from the list:', () => store.shown.setOff(id, Date.now()));
      services.news('projects');
      await attempt('The agents in what the owner took back could not be ended:', () => core.leave(id));
      await attempt('The shells in what the owner took back could not be ended:', async () => {
        for (const shell of await shells.list()) if (shell.projectId === id) await shells.close(shell.id, true);
      });
    }
  }
  /** What the owner gives stands in their list, once: they may take it off themselves. A folder that is missing, as on a disk that is not plugged in, is looked for again. */
  async function takeShared(): Promise<void> {
    clearTimeout(later);
    const taken = (store.settings.get('all', 'shared') ?? []) as string[];
    const now = shared();
    const missing: string[] = [];
    for (const folder of now) if (!taken.includes(folder)) await services.projects.add(folder).catch(() => missing.push(folder));
    store.settings.set('all', 'shared', now.filter((folder) => !missing.includes(folder)));
    if (missing.length > 0) later = setTimeout(taking, looksAgain).unref();
    if (missing.join() !== told) console.error('What the owner shares and is not there now:', (told = missing.join()));
    // It may have been taken back while it was put in.
    await giveBack();
  }
  let told = '';
  let later: NodeJS.Timeout | undefined;
  let last = Promise.resolve();
  const taking = () => {
    // Not in line: a folder on a computer that does not answer may hold that up for long.
    void attempt('What the owner took back could not be given back:', giveBack);
    last = last.then(takeShared).catch((error) => console.error('What the owner shares could not be taken over:', error)).then(tell);
  };

  process.on('message', (word: ToGuest) => {
    if (word.do === 'now') taking();
    else if (word.do === 'code') say({ say: 'done', n: word.n, code: door.codeIn() });
    else if (word.do === 'stand') (tell(), say({ say: 'done', n: word.n, code: '' }));
    else end();
  });
  process.on('disconnect', end);
  taking();
  say({ say: 'ready' });
}
