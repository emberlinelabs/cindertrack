import path from 'node:path';

import { repositoryOf } from './git/run.ts';
import { removeWorktree, untilAlone, worktrees } from './git/worktree.ts';
import type { Store } from './store/open.ts';

interface Cut {
  name: string;
  project: string;
  /** The commit it was cut at. */
  base: string;
  /** Its branch; a core of before left it out. */
  branch?: string;
}
const where = ['all', 'cut'] as const;

/**
 * A folder is known only once it is made and its chat or its run is written down. So each is noted before Git begins, and what a core that was
 * killed in between has left is taken away by the next one, unless something was done in it.
 */
export function cutsOn({ settings, chats, scheduleRuns }: Pick<Store, 'settings' | 'chats' | 'scheduleRuns'>) {
  const noted = () => (settings.get(...where) ?? []) as Cut[];
  // Its name ends with signs made by chance, so no folder of somebody else has it.
  const isOf = ({ name }: Cut, folder: string) => folder.split(path.sep).some((part) => part.endsWith(`-${name}`));
  function unknown(cuts: Cut[]): Cut[] {
    const known = [...chats.lines().map(({ folder }) => folder), ...scheduleRuns.open().flatMap(({ place }) => place?.folder ?? [])];
    return cuts.filter((cut) => !known.some((folder) => isOf(cut, folder)));
  }
  // Read before this core cuts any itself.
  const old = noted();

  async function clear(cut: Cut): Promise<void> {
    const repository = await repositoryOf(cut.project);
    // Its Git may still be at it.
    await untilAlone(repository);
    const left = (await worktrees(repository)).find(({ folder }) => isOf(cut, folder));
    if (left && unknown([cut]).length > 0) await removeWorktree(left.folder, { branch: cut.branch ?? `goal/${cut.name}`, into: [cut.base], repository });
  }

  return {
    note(cut: Cut): void {
      settings.set(...where, [...unknown(noted()), cut]);
    },
    async clearOld(): Promise<void> {
      for (const cut of unknown(old)) await clear(cut).catch((error) => console.error(`What was left of ${cut.name} could not be cleared away:`, error));
      const rest = noted().filter(({ name }) => !old.some((one) => one.name === name));
      settings.set(...where, rest.length > 0 ? rest : null);
    },
  };
}
