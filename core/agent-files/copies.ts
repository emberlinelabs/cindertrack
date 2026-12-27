import { cpSync, constants, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { newId } from '../../protocol/ids.ts';
import { writePrivate } from '../private-file.ts';

/** What was there before we changed or deleted it. It may hold secrets, so nobody but the person can read it, and it is never sent anywhere. */

const NoteSchema = z.object({
  id: z.string(),
  /** Where it lay, links followed. */
  path: z.string(),
  why: z.enum(['changed', 'deleted']),
  what: z.enum(['file', 'folder', 'link']),
  at: z.number(),
  /** Where the link led. */
  link: z.string().optional(),
  /** The version we left behind. As long as it is there, the state before ours is this copy. */
  wrote: z.string().optional(),
});
export type Note = z.infer<typeof NoteSchema>;
export type Copies = ReturnType<typeof copiesIn>;

const keptFor = 30 * 24 * 60 * 60 * 1000;

export function copiesIn(data: string, now: () => number = Date.now) {
  const top = path.join(data, 'agent-files/copies');
  const noteOf = (id: string) => path.join(top, id, 'note.json');
  const heldIn = (id: string) => path.join(top, id, 'held');

  function read(id: string): Note | null {
    try {
      return NoteSchema.parse(JSON.parse(readFileSync(noteOf(id), 'utf8')));
    } catch {
      return null;
    }
  }

  /** The newest first; what is older than 30 days is thrown away. */
  function list(): Note[] {
    const notes: Note[] = [];
    for (const id of existsSync(top) ? readdirSync(top) : []) {
      const note = read(id);
      const at = note?.at ?? lstatSync(path.join(top, id)).mtimeMs;
      if (now() - at > keptFor) rmSync(path.join(top, id), { recursive: true, force: true });
      else if (note) notes.push(note);
    }
    return notes.sort((a, b) => b.at - a.at);
  }

  function keep(real: string, why: Note['why']): Note {
    list();
    const stat = lstatSync(real);
    const what = stat.isSymbolicLink() ? 'link' : stat.isDirectory() ? 'folder' : 'file';
    const id = newId();
    mkdirSync(path.join(top, id), { recursive: true, mode: 0o700 });
    if (what !== 'link') cpSync(real, heldIn(id), { recursive: true, verbatimSymlinks: true, preserveTimestamps: true, mode: constants.COPYFILE_FICLONE });
    // Last: without it the copy does not count.
    const note: Note = { id, path: real, why, what, at: now(), ...(what === 'link' && { link: readlinkSync(real) }) };
    writePrivate(noteOf(id), note);
    return note;
  }

  return {
    list,
    /** Where the copy itself lies; of a link there is none. */
    held: ({ id }: Note): string => heldIn(id),
    /** Copies the file, unless the state it is in is one we wrote. To be called again with the version that was written. */
    beforeChange(real: string, version: string): (wrote: string) => void {
      const note = list().find((one) => one.path === real && one.why === 'changed' && one.wrote === version) ?? keep(real, 'changed');
      return (wrote) => writePrivate(noteOf(note.id), { ...note, wrote });
    },
    /** Takes a file, a folder or a link away. */
    remove(real: string): Note {
      const note = keep(real, 'deleted');
      rmSync(real, { recursive: true });
      return note;
    },
    /** Puts it back to where it lay. What is there now is copied first. */
    putBack({ id, path: real, what, link }: Note): void {
      const fresh = path.join(path.dirname(real), `.${path.basename(real)}.${newId()}`);
      mkdirSync(path.dirname(real), { recursive: true });
      if (what === 'link') symlinkSync(link!, fresh);
      else cpSync(heldIn(id), fresh, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
      if (lstatSync(real, { throwIfNoEntry: false })) {
        keep(real, 'changed');
        rmSync(real, { recursive: true });
      }
      renameSync(fresh, real);
    },
  };
}
