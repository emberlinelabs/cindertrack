import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

import { holdHome } from '../hold.ts';
import { writePrivateText } from '../private-file.ts';
import { needsBack, putBack } from '../store/copies.ts';
import { steps } from '../store/steps.ts';
import { version } from '../version.ts';
import { isUs, keepNote, keepState, noteIn, ourselves, placeOf, stateIn, type Version } from './notes.ts';
import { watcher } from './watch.ts';

/** A new version has shown that it holds once it has worked for so long. Most faults of a start show in the first seconds. */
const holdsAfter = 60_000;
/** And it has so long for that, with its start. */
const seconds = 120;

/** What `watch.sh` starts now is this core. */
export const isWatched = (): boolean => process.env.CINDERTRACK_WATCHED === String(process.ppid);
/** For the watcher: start what the notes name now. */
export const goesOver = 75;
/** For the watcher: another program has the port or the data. */
export const isKept = 69;

/** `command`: with its program and its words. `took`: milliseconds in which it was tried, for a large database takes as long again. */
export interface Over { to: Version; command: string[]; took: number; back: string[] }

/** Writes down what comes after this core and that this one is to go on otherwise, and gives the command that is to take its place. */
export function goOver(data: string, { to, command, took, back }: Over): string[] {
  const place = placeOf(data);
  mkdirSync(place, { recursive: true, mode: 0o700 });
  const write = (name: string, text: string) => writePrivateText(path.join(place, name), text);
  write('start', `${command.join('\n')}\n`);
  write('back', `${back.join('\n')}\n`);
  write('seconds', `${seconds + Math.ceil((3 * took) / 1000)}\n`);
  write('watch.sh', watcher);
  // Where the disk is full in between, this one goes on, and the note still names it.
  keepState(data, 'trying');
  keepNote(data, { now: to, before: ourselves(), failed: null, at: Date.now() });
  return ['/bin/sh', path.join(place, 'watch.sh'), place];
}

/**
 * Once the folder is ours and before the data are opened: where the version that took over from this one did not hold, this one is the newest again,
 * with data it can read. That is known by the notes and not only by the word of the watcher, which a full disk or a power cut may have kept back.
 */
export function comeBack(data: string): void {
  const [note, state] = [noteIn(data), stateIn(data)];
  if (!note || state === null || state === 'stands') return;
  if (isUs(note.now)) {
    // Started once more by somebody who goes past the command, as `run.sh` does: it has yet to show that it holds.
    if (state === 'back') keepState(data, 'trying');
    return;
  }
  if (!isUs(note.before)) return;
  const people = path.join(data, 'people');
  let isBare = putBack(path.join(data, 'cindertrack.db'), steps.length);
  for (const home of existsSync(people) ? readdirSync(people).map((id) => path.join(people, id, 'data')) : []) {
    const file = path.join(home, 'cindertrack.db');
    if (!needsBack(file, steps.length)) continue;
    // Their core may only just be ending.
    const letGo = holdHome(home, '', 20_000);
    isBare = putBack(file, steps.length) || isBare;
    letGo();
  }
  console.error(`CinderTrack ${note.now.version} did not hold, so ${version} goes on.`);
  keepNote(data, { now: ourselves(), before: null, failed: { version: note.now.version, at: Date.now(), isBare }, at: Date.now() });
  keepState(data, 'stands');
}

/**
 * Says of a version on trial that it holds, once it has worked for a while, has taken up what the one before left and still answers. One that
 * does not ends, and the watcher goes back. Gives back what stops the waiting.
 */
export function holdOn({ data, address, recovered, after = holdsAfter, fail }: { data: string; address: string; recovered: Promise<unknown>; after?: number; /** Ends this core as after an error nobody caught. */ fail(error: Error): void }): () => void {
  const note = noteIn(data);
  if (stateIn(data) !== 'trying' || !isUs(note?.now)) return () => {};
  let isUp = false;
  void recovered.then(() => (isUp = true), () => {});
  // One that was started anew meanwhile goes on with its time, as the watcher does.
  const since = Date.now() - note!.at;
  const timer = setTimeout(async () => {
    try {
      if (!isUp) throw new Error('What the version before left could not be taken up');
      const page = await fetch(address, { signal: AbortSignal.timeout(10_000) });
      if (page.status >= 500) throw new Error(`The page is not given out: ${page.status}`);
      keepState(data, 'stands');
      await tidy(data);
    } catch (error) {
      if (stateIn(data) === 'trying') fail(error as Error);
      else console.error('Old versions could not be cleared away:', error);
    }
  }, Math.max(after - since, Math.min(after, 10_000)));
  return () => clearTimeout(timer);
}

/** Takes away what was brought once and is neither in use nor the one to go back to. A runner or a shell may still be of an old one. */
export async function tidy(data: string): Promise<void> {
  // As the list of processes names it, also where the data folder lies behind a link.
  const place = realpathSync(placeOf(data));
  const note = noteIn(data);
  const { stdout } = await promisify(execFile)('ps', ['-axww', '-o', 'command='], { maxBuffer: 64 * 1024 * 1024 });
  for (const one of readdirSync(place, { withFileTypes: true })) {
    if (!one.isDirectory()) continue;
    const folder = path.join(place, one.name) + path.sep;
    // What came since this core began belongs to an update that is under way.
    const isNew = statSync(folder).mtimeMs > Date.now() - process.uptime() * 1000;
    if (!isNew && ![note?.now, note?.before].some((version) => version?.root.startsWith(folder)) && !stdout.includes(folder)) rmSync(folder, { recursive: true, force: true });
  }
}
