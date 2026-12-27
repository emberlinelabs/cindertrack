import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { writePrivate, writePrivateText } from '../private-file.ts';
import { programAt, root } from '../programs.ts';
import { steps } from '../store/steps.ts';
import { version } from '../version.ts';

/** A CinderTrack on this computer. `root`: where its `package.json` lies. `program`: what its core is started with, by which two builds of one checkout are told apart. `knows`: how many steps of the store. */
const VersionSchema = z.object({ version: z.string(), root: z.string(), program: z.string(), knows: z.number() });
export type Version = z.infer<typeof VersionSchema>;

const NoteSchema = z.object({
  now: VersionSchema,
  /** The one it took the place of, while that is there. */
  before: VersionSchema.nullable(),
  /** The one that was tried and did not hold. `isBare`: the data are those of before it. */
  failed: z.object({ version: z.string(), at: z.number(), isBare: z.boolean() }).nullable().default(null),
  at: z.number(),
});
export type Note = z.infer<typeof NoteSchema>;

/** Holds the versions that were brought, and what `watch.ts` reads. */
export const placeOf = (data: string): string => path.join(data, 'versions');
export const ourselves = (): Version => ({ version, root, program: programAt('core/main'), knows: steps.length });
/** Whether it is this very core. */
export const isUs = (one: Version | null | undefined): boolean => one?.program === programAt('core/main');

export function noteIn(data: string): Note | null {
  try {
    return NoteSchema.safeParse(JSON.parse(readFileSync(path.join(placeOf(data), 'note.json'), 'utf8'))).data ?? null;
  } catch {
    return null;
  }
}

export function keepNote(data: string, note: Note): void {
  mkdirSync(placeOf(data), { recursive: true, mode: 0o700 });
  writePrivate(path.join(placeOf(data), 'note.json'), note);
}

/** `trying`: a new version has yet to show that it holds. `back`: it did not, and the one before is to go on. */
export type State = 'trying' | 'stands' | 'back';

export function stateIn(data: string): State | null {
  const file = path.join(placeOf(data), 'state');
  return existsSync(file) ? (readFileSync(file, 'utf8').trim() as State) : null;
}
export const keepState = (data: string, state: State): void => writePrivateText(path.join(placeOf(data), 'state'), `${state}\n`);
