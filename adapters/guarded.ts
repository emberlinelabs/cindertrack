import { lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';

/** Folders whose files start programs, or say what an agent may do. No mode of a chat lets an agent write there unasked. */
const guarded = new Set(['.git', '.pi', '.agents']);

/** `below`: a real path as seen from the project, see `realPlace`. `also`: names, in small letters, that mean such a thing to this agent. */
export const isGuarded = (below: string, also: ReadonlySet<string> = guarded): boolean => below.split(path.sep).map(folded).some((part) => guarded.has(part) || also.has(part));

/** A disk that ignores case also takes other letters for these, and some disks do not see invisible ones. */
const folded = (name: string) => name.normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '').toLowerCase();

/** Links followed; for what does not exist yet, through its nearest folder that does. Null: nobody can say where it would lead. */
export function realPlace(place: string): string | null {
  let rest = '';
  for (let at = place; ; at = path.dirname(at)) {
    try {
      return path.join(realpathSync.native(at), rest);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || path.dirname(at) === at) return null;
      // A link that leads nowhere yet: writing would make the file at its other end.
      if (lstatSync(at, { throwIfNoEntry: false })) return null;
      rest = path.join(path.basename(at), rest);
    }
  }
}
