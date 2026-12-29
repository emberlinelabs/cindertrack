import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, mkdirSync, openSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { reachCore, type Reached } from '../core/command/reach.ts';
import { isHeld } from '../core/hold.ts';
import type { Restart } from '../protocol/more-settings.ts';

export interface Programs {
  /** A Node that can run the core. */
  node: string;
  /** The command `cindertrack` of the packed build. */
  command: string;
}
/** `child`: the core this app has started; null for one that was there. */
export interface Brought { core: Reached; child: ChildProcess | null }

const firstPort = 3010;
const morePorts = 10;

/** The core of the data folder: the one that is there, else a new one, which lives on if this app dies. */
export async function bringCore({ programs, environment, home, log }: { programs: Programs; environment(): Promise<NodeJS.ProcessEnv>; home: string; log: string }): Promise<Brought> {
  const there = await reachCore(home);
  if (there) return { core: there, child: null };
  const its = await environment();

  mkdirSync(path.dirname(log), { recursive: true });
  const out = openSync(log, 'a', 0o600);
  const from = statSync(log).size;
  const CINDERTRACK_PORT = its.CINDERTRACK_PORT || String(await freePort());
  const child = spawn(programs.node, [programs.command, 'start'], {
    env: { ...its, CINDERTRACK_HOME: home, CINDERTRACK_PORT, CINDERTRACK_IN_APP: '1' }, cwd: homedir(), stdio: ['ignore', out, out], detached: true, windowsHide: true,
  });
  closeSync(out);
  let failed: Error | null = null;
  child.on('error', (error) => (failed = error));
  const isOver = () => failed !== null || child.exitCode !== null || child.signalCode !== null;
  while (!isOver()) {
    const core = await reachCore(home);
    if (core) return { core, child: core.standing.pid === child.pid ? child : null };
    await pause(100);
  }
  // Somebody else has started one in the same moment.
  const other = await reachCore(home);
  if (other) return { core: other, child: null };
  throw failed ?? new Error(readFileSync(log).subarray(from).toString().trim().split('\n').slice(-8).join('\n') || 'The core of CinderTrack ended at once and did not say why.');
}

/** The usual one, else the next that nobody has: a stranger's program there is no reason not to open. */
export async function freePort(first = firstPort): Promise<number> {
  for (let port = first; port < first + morePorts; port++) {
    const server = createServer().listen(port, '127.0.0.1');
    const isFree = await Promise.race([once(server, 'listening').then(() => true), once(server, 'error').then(() => false)]).catch(() => false);
    if (!isFree) continue;
    server.close();
    await once(server, 'close');
    return port;
  }
  return first;
}

/** Has a core whose files were replaced go on out of the new ones. False: they are not of this version, or it is too old to be asked. */
export async function goesOver(core: Reached, version: string): Promise<boolean> {
  try {
    if (!(await core.call<Restart>('GET', '/api/restart')).needed) return false;
    await core.call('POST', '/api/restart', { when: 'now' });
    for (const giveUp = Date.now() + 60_000; Date.now() < giveUp; await pause(200)) {
      if ((await reachCore(core.standing.home).catch(() => null))?.standing.version === version) return true;
    }
  } catch (error) {
    console.error('The core does not go over:', error);
  }
  return false;
}

/** Runners go on; the next core takes them up. */
export async function endCore(core: Reached): Promise<void> {
  await core.call('POST', '/api/end');
  for (const giveUp = Date.now() + 20_000; isHeld(core.standing.home) && Date.now() < giveUp; ) await pause(50);
}
