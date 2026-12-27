import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

import { portName } from '../protocol/git.ts';
import { git, line } from './git/run.ts';
import { within } from './files/places.ts';
import { Refusal } from './refusal.ts';
import type { Store } from './store/open.ts';

const keptAs = ['all', 'trees'] as const;
const portsAs = ['all', 'tree-ports'] as const;
/** Each folder gets ten ports in a row, so that a front and a back both have one. Below all that systems hand out by themselves. */
const [firstPort, step, most] = [20_100, 10, 900];

/** `chat`: made for a chat, and goes with it. `person`: made or chosen by hand, and only a person takes it away. */
type Whose = 'chat' | 'person';

/** The top of the worktree around a folder; null: it is in the checkout the repository was made in, or in none. Said at once, for programs that are about to start. */
function worktreeAround(folder: string): string | null {
  for (let at = folder; ; at = path.dirname(at)) {
    const mark = path.join(at, '.git');
    const found = statSync(mark, { throwIfNoEntry: false });
    // A repository inside another one has a file there too, which leads elsewhere.
    if (found?.isFile()) return /^gitdir: .*[/\\]worktrees[/\\][^/\\]+\s*$/.test(readFileSync(mark, 'utf8')) ? at : null;
    if (found || path.dirname(at) === at) return null;
  }
}

/** The first of the ports that belong to the worktree around this folder; null: it is in none. */
export function portOf(settings: Store['settings'], folder: string): number | null {
  const top = worktreeAround(folder);
  if (top === null) return null;
  const known = (settings.get(...portsAs) ?? {}) as Record<string, number>;
  if (known[top]) return known[top]!;
  const left = Object.entries(known).filter(([one]) => existsSync(one));
  const taken = new Set(left.map(([, port]) => port));
  const port = Array.from({ length: most }, (_, at) => firstPort + at * step).find((one) => !taken.has(one));
  if (!port) return null;
  settings.set(...portsAs, { ...Object.fromEntries(left), [top]: port });
  return port;
}

/** What a program started there gets, so that servers of two folders do not want the same port. */
export function portFor(settings: Store['settings'], folder: string | undefined): Record<string, string> {
  const port = folder === undefined ? null : portOf(settings, folder);
  return port === null ? {} : { [portName]: String(port) };
}

/** Which worktrees go with their chats, and which are the person's. */
export function treesOn({ settings }: Pick<Store, 'settings'>, home: string) {
  const own = path.join(realpathSync(home), 'worktrees');
  const kept = () => (settings.get(...keptAs) ?? {}) as Record<string, Whose>;

  /** The worktree of ours that this folder is in. */
  function inOwn(folder: string): string | null {
    const [name] = path.relative(own, folder).split(path.sep);
    return name && name !== '..' && !path.isAbsolute(name) ? path.join(own, name) : null;
  }

  return {
    /** Null: it lies where all of ours do, and was made for a chat. */
    note(top: string, whose: Whose): void {
      const here = Object.fromEntries(Object.entries(kept()).filter(([one]) => existsSync(one) || existsSync(`${one}.going`)));
      if (whose === 'person' || inOwn(top) === null) here[top] = whose;
      settings.set(...keptAs, Object.keys(here).length > 0 ? here : null);
    },
    /** The worktree around this folder that goes when its last chat is deleted. */
    ofChats(folder: string): string | null {
      const all = kept();
      const far = Object.keys(all).find((top) => within(top, folder) !== null);
      const top = far ?? inOwn(folder);
      return top !== null && all[top] !== 'person' ? top : null;
    },
    isOfPerson: (folder: string): boolean => Object.entries(kept()).some(([top, whose]) => whose === 'person' && within(top, folder) !== null),
  };
}
export type Trees = ReturnType<typeof treesOn>;

/** Where new worktrees of a repository are made, by what the person wrote: nothing for our own folder, else a path, from the project's top if it is no whole one. */
export async function folderForTrees(top: string, home: string, wanted: string): Promise<string | undefined> {
  if (!wanted.trim()) return undefined;
  const folder = path.resolve(top, wanted.trim().replace(/^~(?=\/|$)/, homedir()));
  if (within(realpathSync(home), folder) !== null) throw new Refusal(409, 'cannot', 'That folder belongs to CinderTrack itself. Choose another one for the worktrees of this project.');
  const inside = within(top, folder);
  if (inside !== null && (inside === '' || inside.split(path.sep).includes('.git') || line(await git(top, ['check-ignore', '--', `${inside}/x`], { ok: [0, 1, 128] })) === '')) {
    throw new Refusal(409, 'cannot', 'The folder for worktrees lies in the project, and Git does not ignore it. Ignore it or choose another one.');
  }
  return folder;
}
