import { createHash } from 'node:crypto';
import { existsSync, globSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { usualBranch, type Loss, type Removed, type Worktree } from '../../protocol/git.ts';
import { newId } from '../../protocol/ids.ts';
import { Refusal } from '../refusal.ts';
import { isBranch } from './base.ts';
import { copyAcross, ignoredIn, isWithin, safeToCopy } from './ignored.ts';
import { changes, commitOf, contains, look } from './look.ts';
import { git, inTurn, line, list, minute, ours, repositoryOf, run, type Write } from './run.ts';
import { Stop } from './stuck.ts';

export type { Loss, Removed, Worktree };

/** The main checkout first. */
export async function worktrees(folder: string): Promise<Worktree[]> {
  const found: Worktree[] = [];
  for (const field of list(await git(folder, ['worktree', 'list', '--porcelain', '-z']))) {
    const [name, ...rest] = field.split(' ');
    const value = rest.join(' ');
    const last = found.at(-1)!;
    if (name === 'worktree') found.push({ folder: value, head: null, branch: null, locked: false });
    else if (name === 'HEAD') last.head = value;
    else if (name === 'branch') last.branch = value.replace(/^refs\/heads\//, '');
    else if (name === 'locked') last.locked = true;
  }
  return found;
}

// shortcut: told by words of the title alone; let the agent or the person choose once it guesses wrong too often.
const mends = /(?<!\p{L})(?:fix(?:es|ed)?|bug(?:s|fix)?|hotfix|sửa|lỗi)(?!\p{L})/iu;
export const branchOf = (title: string, name: string, format: string = usualBranch) =>
  format.replaceAll('{type}', mends.test(title.normalize('NFC')) ? 'bugfix' : 'feat').replace('{name}', name);

export type Made = {
  folder: string;
  branch: string;
  base: string;
  /** The branch the person's checkout was on, null when on none. */
  from: string | null;
  /** Ignored files that `.worktreeinclude` names, and those of them that were not safe to copy. */
  copied: string[];
  notCopied: string[];
};

/** A checkout of its own for a goal, below `home` or in the folder `below`, on a branch called as `branches` says. `base` null: the commit the project is at. `name`: one that `goalName` gave before, so that what is left of a killed try can be found. `noted` hears of it before anything is made. `isForeign`: somebody else wrote what is checked out, so no hook runs, which might start something of it. `upstream`: the branch of a server its work goes back to. */
export async function makeWorktree(order: { project: string; home: string; below?: string; branches?: string; title: string; base: string | null; name?: string; noted?(name: string, base: string, branch: string): void; isForeign?: boolean; upstream?: string | null }): Promise<Made> {
  await repositoryOf(order.project);
  const top = realpathSync(line(await git(order.project, ['rev-parse', '--show-toplevel'])));
  const base = await commitOf(top, order.base ?? 'HEAD');
  if (!base) throw new Stop({ kind: 'gone', what: 'commit', name: order.base ?? top });
  const from = (await look(top))?.branch ?? null;

  const name = order.name ?? goalName(order.title);
  const branch = branchOf(order.title, name, order.branches);
  const folder = placeFor(top, order, name);
  order.noted?.(name, base, branch);
  await inTurn(top, async (write) => {
    try {
      await write(top, [...(order.isForeign ? ['-c', 'core.hooksPath=/dev/null'] : []), 'worktree', 'add', '-q', '--no-track', '-b', branch, folder, base]);
    } catch (error) {
      // A hook after the checkout sets the exit code too.
      if ((await look(folder))?.head === base && (await changes(folder)).length === 0) return;
      if (existsSync(folder)) await write(top, ['worktree', 'remove', '--force', folder]);
      if (await commitOf(top, `refs/heads/${branch}`)) await write(top, ['update-ref', '-d', `refs/heads/${branch}`, base]);
      throw error;
    }
    if (order.upstream) await write(top, ['branch', '-q', `--set-upstream-to=${order.upstream}`, branch]);
  });
  return { folder, branch, base, from, ...(await copyIncluded(top, folder)) };
}

/** The folder of a new worktree; the one it lies in is there from then on. */
function placeFor(top: string, { home, below = path.join(home, 'worktrees') }: { home: string; below?: string }, name: string): string {
  mkdirSync(below, { recursive: true, mode: 0o700 });
  return path.join(realpathSync(below), `${plain(path.basename(top)) || 'project'}-${name}`);
}

/**
 * A checkout that a person asks for by the name of its branch: one that is there, here or on the server, is opened as it stands; else it begins at the commit
 * the project is at, or at the branch `from`, by its full name.
 */
export async function openWorktree(order: { project: string; home: string; below?: string; branch: string; from?: string }): Promise<{ folder: string; branch: string }> {
  await repositoryOf(order.project);
  const top = realpathSync(line(await git(order.project, ['rev-parse', '--show-toplevel'])));
  const { branch } = order;
  if (branch.startsWith('-') || (await git(top, ['check-ref-format', `refs/heads/${branch}`], { ok: [0, 1] })).code !== 0) throw new Refusal(400, 'bad-name', 'Git takes no branch of this name.');
  const others = String((await git(top, ['remote'])).out).split('\n').filter(Boolean);
  const isHere = (await commitOf(top, `refs/heads/${branch}`)) !== null;
  const [there] = isHere ? [] : (await Promise.all(others.map(async (remote) => ((await commitOf(top, `refs/remotes/${remote}/${branch}`)) ? remote : null)))).filter((one) => one !== null);
  if (order.from && !(await isBranch(top, order.from))) throw new Refusal(400, 'not-understood', 'That is neither a branch nor a commit.');
  const head = await commitOf(top, order.from ?? 'HEAD');
  if (!head) throw new Stop(order.from ? { kind: 'gone', what: 'branch', name: order.from } : { kind: 'gone', what: 'commit', name: top });
  const open = isHere && (await worktrees(top)).find((one) => one.branch === branch);
  if (open) throw new Refusal(409, 'open', `This branch is open already, in ${open.folder}.`);
  let folder = placeFor(top, order, plain(branch) || 'tree');
  if (existsSync(folder)) folder = placeFor(top, order, goalName(branch));
  const words = isHere ? [folder, branch] : there ? ['--track', '-b', branch, folder, `refs/remotes/${there}/${branch}`] : ['--no-track', '-b', branch, folder, head];
  await inTurn(top, (write) => write(top, ['worktree', 'add', '-q', ...words]));
  await copyIncluded(top, folder);
  return { folder, branch };
}

/** Such as `fix-the-path-x7k2`. */
export const goalName = (title: string): string => `${plain(title) || 'goal'}-${newId().slice(0, 4)}`;

const plain = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-/, '')
    .slice(0, 40)
    .replace(/-$/, '');

const include = '.worktreeinclude';

/** The ignored files of `folder` that the project's `.worktreeinclude` names. */
async function included(top: string, folder: string): Promise<string[]> {
  if (!lstatSync(path.join(top, include), { throwIfNoEntry: false })?.isFile()) return [];
  const named = list(await git(folder, ['ls-files', '-z', '--others', '--ignored', `--exclude-from=${path.join(top, include)}`]));
  return onlyIgnored(folder, named.filter((file) => !file.endsWith('/')));
}

async function onlyIgnored(folder: string, files: string[]): Promise<string[]> {
  if (files.length === 0) return [];
  return list(await git(folder, ['check-ignore', '-z', '--stdin'], { input: files.map((file) => `${file}\0`).join(''), ok: [0, 1] }));
}

async function copyIncluded(top: string, folder: string): Promise<{ copied: string[]; notCopied: string[] }> {
  const files = await included(top, top);
  // What the goal's commit does not ignore would be committed with its work.
  const copied = copyAcross(top, folder, await onlyIgnored(folder, safeToCopy(top, folder, files)));
  return { copied, notCopied: files.filter((file) => !copied.includes(file)) };
}

/** What goes with a worktree and its branch. `ofGoal`: files that are named even where a tool could make them again. */
export async function wouldLose(folder: string, branch: string, ofGoal: string[] = []): Promise<Loss> {
  const place = await look(folder);
  if (!place) throw new Stop({ kind: 'gone', what: 'folder', name: folder });
  if (place.gitFolder === place.repository) throw new Error(`${folder} is the main checkout`);
  const all = await worktrees(folder);
  const open = (await changes(folder)).map((change) => change.path);
  const { files: ignored, again } = await ignoredIn(folder, all[0]!.folder);
  const files = [...new Set([...open, ...ignored, ...ofGoal.filter((file) => isWithin(folder, path.join(folder, file)) && existsSync(path.join(folder, file)))])];

  const submodules = list(await git(folder, ['ls-files', '-z', '--stage'])).filter((record) => record.startsWith('160000 '));
  const repositories = [...submodules.map((record) => record.slice(record.indexOf('\t') + 1)), ...open.filter((file) => file.endsWith('/'))].filter((file) => existsSync(path.join(folder, file, '.git')));

  const tips = (await Promise.all(['HEAD', `refs/heads/${branch}`].map((name) => commitOf(folder, name)))).filter((tip) => tip !== null);
  const log = list(await git(folder, ['log', '-z', '--format=%H %s', ...tips, '--not', `--exclude=${branch}`, '--branches', '--tags', '--remotes', '--']));
  const commits = log.map((record) => ({ id: record.slice(0, record.indexOf(' ')), title: record.slice(record.indexOf(' ') + 1) }));

  const loss = { files, again, commits, repositories, running: await runningIn(folder), busy: place.busy, locked: all.find((one) => one.folder === folder)?.locked ?? false };
  const states = files.map((file) => {
    const found = lstatSync(path.join(folder, file), { throwIfNoEntry: false });
    return [found?.size, found?.mtimeMs];
  });
  return { ...loss, token: createHash('sha256').update(JSON.stringify([loss, place.head, states])).digest('hex') };
}

const isNothing = (loss: Loss): boolean => !loss.files.length && !loss.commits.length && !loss.repositories.length && !loss.running.length && !loss.busy;

/**
 * Processes that have their folder in one of these, but for a Git that this core itself lets look at it: a page may be open. shortcut: Windows does not tell, so there it fails
 * and a worktree stays until Windows is supported.
 */
async function runningIn(...folders: string[]): Promise<Loss['running']> {
  const isOurs = (name: string, parent: number) => name === 'git' && parent === process.pid;
  const isIn = (cwd: string) => folders.some((folder) => isWithin(folder.normalize('NFC'), cwd.normalize('NFC')));
  if (process.platform === 'linux') {
    return globSync('/proc/[0-9]*').flatMap((own) => {
      try {
        const name = readFileSync(`${own}/comm`, 'utf8').trim();
        const parent = Number(readFileSync(`${own}/status`, 'utf8').match(/^PPid:\s*(\d+)/m)?.[1]);
        return isIn(readlinkSync(`${own}/cwd`)) && !isOurs(name, parent) ? [{ pid: Number(path.basename(own)), name }] : [];
      } catch {
        // It has ended, or is another user's.
        return [];
      }
    });
  }
  const { out } = await run('/usr/sbin/lsof', ['-w', '-n', '-P', '-d', 'cwd', '-FpcRn'], '/', { ok: [0, 1], env: { LC_ALL: 'en_US.UTF-8' } });
  const found: Loss['running'] = [];
  let [pid, name, parent] = [0, '', 0];
  for (const field of String(out).split('\n')) {
    if (field[0] === 'p') pid = Number(field.slice(1));
    else if (field[0] === 'c') name = field.slice(1);
    else if (field[0] === 'R') parent = Number(field.slice(1));
    else if (field[0] === 'n' && isIn(field.slice(1)) && !isOurs(name, parent)) found.push({ pid, name });
  }
  return found;
}

/** Waits until no program works in a folder any more, or until nobody wants to wait. */
export async function untilEmpty(folder: string, signal: AbortSignal): Promise<void> {
  while (!signal.aborted && (await runningIn(folder)).length > 0) await pause(500, undefined, { signal }).catch(() => {});
}

/** What a folder needs before it is taken away, by the folder that holds it. */
const lastSteps = new Map<string, (folder: string) => Promise<void>>();
/** `work` runs in every folder right in `above` before that is removed, and throws where it has to stay. Gives back what ends that. */
export function beforeGoing(above: string, work: (folder: string) => Promise<void>): () => void {
  lastSteps.set(above, work);
  return () => void (lastSteps.get(above) === work && lastSteps.delete(above));
}
export const lastStepIn = async (folder: string): Promise<void> => lastSteps.get(path.dirname(folder))?.(folder);

/** Waits for commands of ours that a killed core left running in this repository: two Gits at work in one folder undo each other. */
export async function untilAlone(repository: string): Promise<void> {
  const folders = [repository, ...(await worktrees(repository)).map((one) => one.folder)];
  for (const end = Date.now() + 30 * minute; ; await pause(250)) {
    const lines = String((await run('ps', ['-axwwo', 'pid=,ppid=,args='], '/')).out).split('\n');
    const old = lines.filter((one) => one.includes(` ${ours.join(' ')} `) && Number(one.trim().split(/\s+/)[1]) !== process.pid).map((one) => Number.parseInt(one, 10));
    if (old.length === 0) return;
    const here = (await runningIn(...folders)).filter((one) => old.includes(one.pid));
    if (here.length === 0) return;
    if (Date.now() > end) throw new Stop({ kind: 'git', said: here.map((one) => `${one.name} ${one.pid}`).join(', ') });
  }
}

/**
 * Removes a goal's worktree and its branch when nothing would be lost and its commits are in one of `into`, or when the person agreed to
 * the loss they were shown. Cut off at any moment, calling it again goes on. `repository` is needed once the folder may be gone.
 * `keepsBranch`: only the folder goes.
 */
export async function removeWorktree(place: string, order: { branch: string; into: string[]; ofGoal?: string[]; agreed?: string; repository?: string; keepsBranch?: boolean }): Promise<Removed> {
  // As Git spells it.
  const folder = path.join(realpathSync(path.dirname(place)), path.basename(place));
  const repository = order.repository ?? (await repositoryOf(folder));
  // Renamed first: that happens at once or not at all, and nobody writes into the new name.
  const going = `${folder}.going`;
  const isLanded = async (commit: string) => {
    for (const name of order.into) {
      const tip = await commitOf(repository, name);
      if (tip && (await contains(repository, tip, commit))) return true;
    }
    return false;
  };
  return inTurn(repository, async (write) => {
    if (existsSync(folder)) {
      const loss = await wouldLose(folder, order.branch, order.ofGoal);
      const head = await commitOf(folder, 'HEAD');
      const may = order.agreed ? order.agreed === loss.token : isNothing(loss) && head !== null && (await isLanded(head));
      if (!may || loss.locked) return { gone: false, loss };
      await lastStepIn(folder);
      renameSync(folder, going);
    }
    if (existsSync(path.join(going, '.git'))) {
      const late = order.agreed ? [] : (await changes(going)).map((change) => change.path);
      if (late.length) return { gone: false, loss: { ...(await comeBack(write, repository, folder, going, order.branch)), files: late } };
      // From here on it is not looked at again.
      rmSync(path.join(going, '.git'));
    }
    rmSync(going, { recursive: true, force: true, maxRetries: 3 });
    // By its own name, never `prune`: that would also forget worktrees on a drive that is not plugged in.
    const known = (await worktrees(repository)).find((one) => one.folder === folder || one.folder === going);
    if (known) await write(repository, ['worktree', 'remove', known.folder]);

    const name = `refs/heads/${order.branch}`;
    const was = await commitOf(repository, name);
    if (!was || order.keepsBranch || (!order.agreed && !(await isLanded(was))) || (await worktrees(repository)).some((one) => one.branch === order.branch)) return { gone: true, branch: null };
    await write(repository, ['update-ref', '-d', name, was]);
    return { gone: true, branch: { name: order.branch, was } };
  });
}

async function comeBack(write: Write, repository: string, folder: string, going: string, branch: string): Promise<Loss> {
  renameSync(going, folder);
  await write(repository, ['worktree', 'repair', folder]);
  return wouldLose(folder, branch);
}
