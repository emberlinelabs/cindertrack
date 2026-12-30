import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { RestartWishSchema, type Release, type Restart } from '../protocol/more-settings.ts';
import type { Topic } from '../protocol/wire.ts';
import { check, type Route } from './http.ts';
import { coreBy, isReplaced, nodeNow, programAt, root } from './programs.ts';
import { Refusal } from './refusal.ts';
import { goesOver, isWatched } from './update/over.ts';
import { programNow, type updatesOn } from './update/update.ts';

/** So long until it is noticed that the files of this core are gone. */
const looksEvery = 5_000;
const startsWithin = 30_000;

/** Whether CinderTrack was updated beneath this core, and the way over to the new one: from any device, for nothing is ended that a phone could not begin again. */
export function restartOn({ news, restart, isQuiet, newer, checked, updates }: { news(topic: Topic): void; /** Ends this core in good order and goes on as this program. */ restart(next: () => string[]): void; updates: ReturnType<typeof updatesOn>; /** Nothing is at work. */ isQuiet(): boolean; newer(): Release | null; checked(): Restart['checked'] }) {
  // Windows cannot put another program in the place of this one.
  const can = process.platform !== 'win32';
  let waits = false;
  const now = (): Restart => ({ needed: isReplaced(), can, waits, newer: newer(), checked: checked(), ...updates.now() });
  let before = isReplaced();
  const timer = setInterval(() => {
    if (waits && isQuiet() && !updates.isUnder()) {
      waits = false;
      void begin().catch(() => news('restart'));
    }
    if (before === isReplaced()) return;
    before = !before;
    news('restart');
  }, looksEvery).unref();

  async function begin(): Promise<void> {
    const program = programAt('core/main');
    // A new build is tried first, and has a way back. This one ends only for one that runs: the new files may still be on their way.
    const isNew = (await programNow().catch(() => null)) !== program;
    const command = coreBy(program);
    await (isNew ? updates.overToBuild() : promisify(execFile)(nodeNow(), [path.join(root, 'cindertrack.mjs'), '--version'], { cwd: homedir(), timeout: startsWithin })).catch((error: Error & { stderr?: string }) => {
      console.error('The new CinderTrack does not start:', error);
      throw new Refusal(409, 'not-ready', 'The new CinderTrack does not start yet, so this one goes on. Try again once it is wholly installed.');
    });
    // The answer goes first.
    if (!isNew) setTimeout(restart, 200, () => command);
  }

  const routes: Route[] = [
    // The command line and the desktop app ask both too.
    { method: 'GET', path: '/api/restart', for: 'computer', run: () => ({ body: now() }) },
    {
      method: 'POST',
      path: '/api/restart',
      for: 'computer',
      async run({ body }) {
        if (!can) throw new Refusal(409, 'cannot', 'On this system CinderTrack has to be ended and started by hand.');
        const { when } = check(RestartWishSchema, body ?? {});
        waits = when === 'quiet';
        if (when === 'now' && !updates.isUnder()) await begin();
        else news('restart');
        return {};
      },
    },
  ];
  return { routes, close: () => clearInterval(timer) };
}

/** In place of this process: whoever started it, a terminal, the system or the app on the desktop, keeps what they have. */
export function goOnAs(command: string[], port: number): never {
  // The one that watches is there already, and reads what comes next.
  if (command[0] === '/bin/sh' && isWatched()) process.exit(goesOver);
  try {
    process.cwd();
  } catch {
    // The folder it was started in went with the old version, and no Node starts in one that is not there.
    process.chdir(homedir());
  }
  // The port it has, so that open pages find it again.
  return process.execve!(command[0]!, command, { ...process.env, CINDERTRACK_PORT: String(port) });
}
