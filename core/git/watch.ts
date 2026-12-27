import { look } from './look.ts';
import { nul } from './own-index.ts';
import { git, list } from './run.ts';
import { Stop } from './stuck.ts';

/** Watches everything below `place` until the function it gives back is called. Paths are told from there; null: something changed, and nobody knows what. */
export type Watch = (place: string, tell: (paths: string[] | null) => void) => () => void;

export type Watched = {
  /** Something was done that may have changed files, such as an act of an agent. */
  poke(): void;
  stop(): void;
};

/** What Git writes when a commit, a branch, the index or a half-done act changes. */
const ofGit = /^(HEAD|index|packed-refs|[A-Z_]+_HEAD|rebase-(merge|apply)|refs\/(heads|remotes|tags)\/.+)$/;

/**
 * Tells when it is worth to read a folder's changes again: after a burst of them is over, at most every 2 seconds, and never for ignored files.
 * It has no clock of its own: where nothing changes, nothing is told. One that never rests is told of every 10 seconds.
 */
export async function watchChanges(folder: string, tell: () => void, watch: Watch): Promise<Watched> {
  const place = await look(folder);
  if (!place) throw new Stop({ kind: 'gone', what: 'folder', name: folder });
  const [calm, apart, longest] = [300, 2000, 10_000];
  let files = new Set<string>();
  let isSure = false;
  let began: number | null = null;
  let told = -Infinity;
  let timer: NodeJS.Timeout | undefined;
  let isOver = false;

  const wait = () => {
    if (isOver) return;
    const now = Date.now();
    began ??= now;
    clearTimeout(timer);
    timer = setTimeout(() => void read(), Math.max(Math.min(calm, began + longest - now), told + apart - now, 0));
  };
  const read = async () => {
    const [these, sure] = [[...files], isSure];
    files = new Set();
    isSure = false;
    began = null;
    if (!sure && (await areIgnored(folder, these))) return;
    if (isOver) return;
    told = Date.now();
    tell();
  };
  const hearGit = (paths: string[]) => {
    if (!paths.some((path) => ofGit.test(path))) return;
    isSure = true;
    wait();
  };
  const know = () => {
    isSure = true;
    wait();
  };

  const stops = [
    watch(folder, (paths) => {
      if (paths === null) return know();
      hearGit(paths.filter((path) => path.startsWith('.git/')).map((path) => path.slice(5)));
      const own = paths.filter((path) => path !== '' && path !== '.git' && !path.startsWith('.git/'));
      // Beyond that it is no question any more whether one of them counts.
      if (files.size + own.length > 5000) isSure = true;
      else for (const path of own) files.add(path);
      if (own.length) wait();
    }),
  ];
  if (place.gitFolder !== `${folder}/.git`) {
    const own = `${place.gitFolder.slice(place.repository.length + 1)}/`;
    // Branches are shared by all worktrees; the rest is this one's own.
    stops.push(watch(place.repository, (paths) => {
      if (paths === null) return know();
      hearGit(paths.flatMap((path) => (path.startsWith(own) ? [path.slice(own.length)] : /^(refs\/|packed-refs$)/.test(path) ? [path] : [])));
    }));
  }
  return {
    poke: know,
    stop() {
      isOver = true;
      clearTimeout(timer);
      for (const stop of stops) stop();
    },
  };
}

async function areIgnored(folder: string, files: string[]): Promise<boolean> {
  if (files.length === 0) return true;
  try {
    return list(await git(folder, ['check-ignore', '-z', '--stdin'], { input: nul(files), ok: [0, 1] })).length === files.length;
  } catch {
    // Such as a path behind a link: better to read once too often. Nobody waits for this, so nothing is thrown.
    return false;
  }
}
