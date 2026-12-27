import type { Doers } from '../../protocol/git.ts';
import type { Deed } from '../store/deeds.ts';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { type Asked, type Changes, listChanges, type Listed } from './changes.ts';
import { knownBy } from './known.ts';
import { spelling, type Spot } from './look.ts';
import { entriesOf } from './own-index.ts';
import { type LandedSpan, ownParts, type Part } from './own-part.ts';
import { commitTree, isSame, treeWith } from './states.ts';

export type Whose = Omit<Changes, 'files'> & {
  /** The files of the chat, also those that it has committed meanwhile. */
  files: (Listed & { by: Doers; /** Not committed yet. */ open: boolean })[];
  /** How many files somebody else changed; `all` lists them too. */
  others: number;
  /** How many of the chat's own are not committed. */
  open: number;
  /** The chat was seen to change a file, also where nothing of it differs any more. */
  edited: boolean;
};

/** A chat in a folder. `ownsAll`: that is a worktree of its own. `landed`: what it brought here from one that is gone. */
export type Worker = { id: string; began: string; ownsAll: boolean; landed?: LandedSpan[] };

/**
 * What a chat changed since it began at the commit `began`. In a worktree of its own everything is its work. In a folder it shares with others
 * only files it was seen to change count, and in those what is not of others.
 */
export const changesOf = async (spot: Spot, chat: Worker, deeds: Deed[], asked?: Omit<Asked, 'base'> & { all?: boolean }): Promise<Whose> => (await workOf(spot, chat, deeds, asked)).whose;

/** The same, with what of its files is the chat's own. A file that is not in `parts` is all the chat's; undefined: nobody can tell. */
export async function workOf(spot: Spot, chat: Worker, deeds: Deed[], { all = false, ...asked }: Omit<Asked, 'base'> & { all?: boolean } = {}): Promise<{ whose: Whose; parts: Map<string, Part | undefined> }> {
  const since = await listChanges(spot, { ...asked, base: chat.began });
  // Without a commit since it began, all of it is open. To read it a second time takes seconds where there are very many files.
  const hasCommitted = since.base.from !== since.head;
  const open = new Set((hasCommitted ? await listChanges(spot) : since).files.flatMap((file) => [file.path, ...(file.from ? [file.from] : [])]));
  const doers = await doersOf(spot.top, deeds);
  const files = since.files.map((file) => {
    const by = [...(doers(file.path) ?? []), ...((file.from && doers(file.from)) || [])];
    const own = chat.ownsAll && !by.some((one) => one.chatId === chat.id) ? [{ chatId: chat.id }, ...by] : by;
    return { ...file, by: [...new Map(own.map((one) => [`${one.chatId}\0${one.helper ?? ''}`, one])).values()], open: open.has(file.path) };
  });
  const mine = files.filter((file) => file.by.some((one) => one.chatId === chat.id));
  const others = files.length - mine.length;
  const edited = mine.length > 0 || deeds.some((deed) => deed.chatId === chat.id);
  if (all) return { whose: { ...since, files, others, edited, open: mine.filter((file) => file.open).length }, parts: new Map() };

  // In a worktree of its own only what another chat did there is not its work.
  const shared = chat.ownsAll ? mine.filter(({ by }) => by.some((one) => one.chatId !== chat.id)) : mine;
  const parts = await ownParts(spot, chat.id, shared.flatMap(namesOf), deeds, chat.landed);
  const base = await baseWithout(spot.top, since.base.from, parts);
  // Against that base only the lines of the chat are left, here and in the differences the page asks for.
  const now = base === null ? null : new Map((await listChanges(spot, { ...asked, base })).files.map((file) => [file.path, file]));
  const own = mine.flatMap(({ by, open: isOpen, ...file }) => {
    const its = now ? now.get(file.path) : file;
    const part = parts.get(file.path);
    return its ? [{ ...its, by, open: isOpen && !(part && isSame(part.back, part.now)) }] : [];
  });
  return { whose: { ...since, ...(base !== null && { base: { from: base, branch: null, fell: false } }), files: own, others, edited, open: own.filter((file) => file.open).length }, parts };
}

export const namesOf = ({ path: file, from }: Pick<Listed, 'path' | 'from'>): string[] => [file, ...(from ? [from] : [])];

/** `from` with these files as they would stand without the chat; null where that is `from` itself. The same files give the same commit. */
function baseWithout(top: string, from: string, parts: Map<string, Part | undefined>): Promise<string | null> {
  const known = [...parts].flatMap(([file, part]) => (part ? [[file, part.without] as const] : []));
  return knownBy(`base ${top} ${from} ${JSON.stringify(known)}`, async () => {
    const were = await entriesOf(top, from, known.map(([file]) => file));
    const other = new Map(known.filter(([file, entry]) => !isSame(entry, were.get(file))));
    return other.size === 0 ? null : commitTree(top, await treeWith(top, from, other), [], { at: 0 });
  });
}

/** Who had a hand in a file, by its name in Git. */
export async function doersOf(top: string, deeds: Deed[]): Promise<(file: string) => Doers | undefined> {
  const spell = await spelling(top);
  const all = new Map<string, Doers>();
  for (const { path: file, times: _, ...doer } of deeds) {
    const name = nameIn(top, file);
    if (name !== null) all.set(spell(name), [...(all.get(spell(name)) ?? []), doer]);
  }
  return (file) => all.get(spell(file));
}

/** A path as Git names it, from one an agent wrote: whole or from the folder, perhaps through a link such as /tmp. Null: it lies elsewhere. */
export function nameIn(top: string, file: string): string | null {
  const full = path.resolve(top, file);
  for (const way of [full, realOf(full)]) if (way.startsWith(top + path.sep)) return way.slice(top.length + 1).split(path.sep).join('/');
  return null;
}

/** The file itself may be gone, or be a link that was changed. */
function realOf(full: string): string {
  const folder = path.dirname(full);
  if (folder === full) return full;
  try {
    return path.join(realpathSync(folder), path.basename(full));
  } catch {
    return path.join(realOf(folder), path.basename(full));
  }
}
