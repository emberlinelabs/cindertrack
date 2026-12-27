import { copyFileSync, existsSync, globSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';

import { adapterOf, realAdapters } from '../../adapters/index.ts';
import { programAt } from '../programs.ts';
import { freeAt } from '../room.ts';
import { openStore } from '../store/open.ts';
import { steps } from '../store/steps.ts';
import { version } from '../version.ts';
import { placeOf } from './notes.ts';

/**
 * What a version says of itself when it is tried out: one line of JSON, read by whichever version is running. It only ever gains. `program`: what the
 * core is started with. `knows`: how many steps of the store. `took`: milliseconds.
 */
export const TriedSchema = z.object({ version: z.string(), program: z.string(), knows: z.number(), took: z.number() });
export type Tried = z.infer<typeof TriedSchema>;

/** What is needed of `runner/socket.ts` to take a runner up. */
const StartSchema = z.object({ token: z.string(), input: z.object({ chatId: z.string(), adapter: z.string() }) });

/**
 * `cindertrack try-out`: the new version opens a copy of the data beside the one that runs, brings it into its shape and reads what a page shows first. It
 * takes up no runner, rings nobody and writes nowhere but into a folder of its own, which is gone afterwards. Throws where something does not go.
 */
export async function tryOut(data: string): Promise<Tried> {
  const began = performance.now();
  mkdirSync(placeOf(data), { recursive: true, mode: 0o700 });
  const folder = mkdtempSync(path.join(placeOf(data), 'try-'));
  try {
    const people = path.join(data, 'people');
    const homes = [data, ...(existsSync(people) ? readdirSync(people).map((id) => path.join(people, id, 'data')) : [])];
    for (const [at, home] of homes.entries()) {
      const from = path.join(home, 'cindertrack.db');
      if (!existsSync(from)) continue;
      const to = path.join(folder, String(at));
      mkdirSync(to, { mode: 0o700 });
      copy(from, path.join(to, 'cindertrack.db'));
      read(path.join(to, 'cindertrack.db'));
      // Its shape was changed: the copy that this makes is as large again.
      rmSync(to, { recursive: true, force: true });
    }
    await Promise.all(realAdapters().map((id) => adapterOf(id)));
    for (const file of globSync('{,people/*/data/}run/*/start.json', { cwd: data })) {
      if (!StartSchema.safeParse(JSON.parse(readFileSync(path.join(data, file), 'utf8'))).success) throw new Error('An agent that works now could not be taken up.');
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  return { version, program: programAt('core/main'), knows: steps.length, took: Math.round(performance.now() - began) };
}

/** As it is in one moment, while the core writes on. */
function copy(from: string, to: string): void {
  const bytes = [from, `${from}-wal`].reduce((sum, file) => sum + (existsSync(file) ? statSync(file).size : 0), 0);
  // Once for this copy, once for the one that is made before the shape is changed, and something is to be left.
  const [needed, free] = [3 * bytes, freeAt(path.dirname(to))];
  if (free !== null && free < needed) throw new Error(`The disk has too little room to try it with a copy of your data: about ${Math.ceil(needed / 1e6)} MB are needed.`);
  const db = new DatabaseSync(from, { readOnly: true, timeout: 5000 });
  try {
    db.prepare('VACUUM INTO ?').run(to);
  } finally {
    db.close();
  }
  const key = (file: string) => file.replace(/\.db$/, '.key');
  if (existsSync(key(from))) copyFileSync(key(from), key(to));
}

/** The lists, and the last page of the chats that were used last. */
function read(file: string): void {
  const store = openStore(file);
  try {
    store.projects.list();
    store.goals.list();
    for (const { id } of store.chats.lines().toSorted((a, b) => b.changedAt - a.changedAt).slice(0, 10)) store.olderRows(id, null, 100);
  } finally {
    store.close();
  }
}
