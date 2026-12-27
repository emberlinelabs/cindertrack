import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

import { newId } from '../protocol/ids.ts';
import { SpaceKindSchema } from '../protocol/more-settings.ts';
import { writePrivate } from './private-file.ts';

export const keptFor = 7 * 24 * 60 * 60_000;

/** `at`: of the piece, as it was offered. `since`: when the person cleared it away. */
const NoteSchema = z.object({ id: z.string(), kind: SpaceKindSchema, piece: z.string(), name: z.string().nullable(), bytes: z.number(), at: z.number().nullable(), since: z.number() });
export type Cleared = z.infer<typeof NoteSchema>;

/**
 * What a person cleared away, for the days in which it can come back: a folder for each with a note, and in it the thing itself, moved here. A thing
 * that would break by being moved has the note alone.
 */
export function clearedIn(folder: string) {
  const thing = (id: string) => path.join(folder, id, 'thing');
  const drop = (id: string) => rm(path.join(folder, id), { recursive: true, force: true });

  return {
    /** The newest first. One whose note cannot be read is left alone. */
    async list(): Promise<Cleared[]> {
      const notes = await Promise.all((await readdir(folder).catch((): string[] => [])).map((id) => readFile(path.join(folder, id, 'note.json'), 'utf8').then((text) => NoteSchema.parse(JSON.parse(text))).catch(() => null)));
      return notes.filter((note) => note !== null).sort((a, b) => b.since - a.since);
    },
    async add(about: Omit<Cleared, 'id'>, real: string | null): Promise<void> {
      const id = newId();
      await mkdir(path.join(folder, id), { recursive: true, mode: 0o700 });
      // Before the thing itself: without a note nobody would find it again.
      writePrivate(path.join(folder, id, 'note.json'), { id, ...about } satisfies Cleared);
      if (real === null) return;
      try {
        await rename(real, thing(id));
      } catch (error) {
        await drop(id);
        throw error;
      }
    },
    /** To where it lay. What was made there since stays beside it. */
    async putBack(id: string, real: string): Promise<void> {
      if (!existsSync(real)) {
        await mkdir(path.dirname(real), { recursive: true, mode: 0o700 });
        await rename(thing(id), real);
      } else {
        for (const name of await readdir(thing(id))) if (!existsSync(path.join(real, name))) await rename(path.join(thing(id), name), path.join(real, name));
        // Names are never used twice, so nothing is left; if it is, it stays here for its days.
        if ((await readdir(thing(id))).length > 0) return;
      }
      await drop(id);
    },
    hasThing: (id: string) => existsSync(thing(id)),
    drop,
  };
}
