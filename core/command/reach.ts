import { readFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { holderOf, isHeld } from '../hold.ts';
import type { DoorNote } from '../main.ts';
import type { Standing } from './standing.ts';

/** The core that works with a data folder, as the command line reaches it. */
export interface Reached {
  standing: Standing;
  /** Throws with the core's own words where it refuses. */
  call<T>(method: 'GET' | 'POST', where: string, body?: object): Promise<T>;
}

/**
 * The core of this data folder, null when there is none. Only the lock says whether there is one; what stands in a file may be left from a
 * core that crashed. That it is this folder's is sure, because no other takes the secret. One that is just starting is waited for.
 */
export async function reachCore(home: string, wait = 15_000): Promise<Reached | null> {
  for (const end = Date.now() + wait; ; await pause(100)) {
    if (!isHeld(home)) return null;
    const note = noteIn(home);
    if (note) {
      const call = <T>(method: 'GET' | 'POST', where: string, body?: object): Promise<T> => ask(note, method, where, body);
      const standing = await call<Standing>('GET', '/api/state').catch(() => null);
      if (standing?.name === 'cindertrack') return { standing, call };
    }
    if (Date.now() > end) throw new Error(`The CinderTrack with the data in ${home} does not answer: ${holderOf(home)}. If it stays so, end that process yourself; agents at work go on.`);
  }
}

function noteIn(home: string): DoorNote | null {
  try {
    return JSON.parse(readFileSync(path.join(home, 'door.json'), 'utf8'));
  } catch {
    return null;
  }
}

async function ask<T>({ address, secret }: DoorNote, method: string, where: string, body?: object): Promise<T> {
  const response = await fetch(address + where, {
    method,
    headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const answer = await response.json();
  if (!response.ok) throw new Error(answer.error?.text ?? `CinderTrack answered with ${response.status}.`);
  return answer as T;
}
