import type { Commit, History } from '../../protocol/git.ts';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Refusal } from '../refusal.ts';
import { type AtWork, mustRest } from './branches.ts';
import { compare, type Compared } from './changes.ts';
import { whyStays } from './commit.ts';
import { emptyTree } from './diff.ts';
import { changes, commitOf, look, ready } from './look.ts';
import { inTheWay, tryFilters } from './merge.ts';
import { nul } from './own-index.ts';
import { git, inTurn, line, list, RunError, type Write } from './run.ts';
import { Stop } from './stuck.ts';

export type { Commit, History };

const nobody: AtWork = () => null;

type Page = {
  /** A branch by its full name, or the commit an earlier page began at. */
  of?: string;
  skip?: number;
  most?: number;
  /** Marks what a chat had a hand in since the commit `began`: each commit with one of `paths`, or with null all of them. */
  own?: { began: string; paths: string[] | null };
};

/** The commits of a branch, or of what is checked out, the newest first and each before its parents. */
export async function history(folder: string, { of = 'HEAD', skip = 0, most = 50, own }: Page = {}): Promise<History> {
  const tip = await commitOf(folder, of);
  if (!tip) {
    if (of === 'HEAD') return { tip: null, commits: [], more: false };
    throw new Stop({ kind: 'gone', what: 'branch', name: of });
  }
  const args = ['-c', 'log.showSignature=false', 'log', '-z', '--topo-order', '-n', String(most + 1), `--skip=${skip}`, '--decorate=full', `--format=${commitFormat}`];
  // Other refs, such as a stash or ours, may stand on the same commits.
  const kinds = ['refs/heads/', 'refs/remotes/', 'refs/tags/'].map((kind) => `--decorate-refs=${kind}`);
  const all = list(await git(folder, [...args, ...kinds, tip, '--']));
  const mine = own && (await touching(folder, tip, own));
  const commits = all.slice(0, most).map(readCommit).map((commit) => (mine ? { ...commit, own: mine.has(commit.id) } : commit));
  const isOpen = skip === 0 && tip === (await commitOf(folder, 'HEAD')) && (of === 'HEAD' || of === `refs/heads/${(await look(folder))?.branch}`);
  return { tip, commits, more: all.length > most, ...(isOpen && { loose: (await whyStays(folder, tip)) === null }) };
}

/** What `git log` is asked for of each commit, and what it says read again. */
export const commitFormat = '%H%x1f%P%x1f%an%x1f%ct%x1f%D%x1f%s';
export function readCommit(record: string): Commit {
  const [id = '', parents = '', author = '', at = '', refs = '', ...subject] = record.split('\x1f');
  return { id, parents: parents.split(' ').filter(Boolean), author, at: Number(at) * 1000, subject: subject.join(' '), refs: refs.split(', ').map((ref) => ref.replace(/^(HEAD -> |tag: )/, '')).filter((ref) => ref.startsWith('refs/')).sort() };
}

async function touching(folder: string, tip: string, { began, paths }: NonNullable<Page['own']>): Promise<Set<string>> {
  // Without a path Git would list them all.
  if (paths?.length === 0) return new Set();
  const input = [tip, ...(began ? [`^${began}`] : []), '--', ...(paths ?? [])].join('\n');
  const { out } = await git(folder, ['--literal-pathspecs', 'rev-list', '--full-history', '--stdin'], { input: `${input}\n` });
  return new Set(String(out).split('\n').filter(Boolean));
}

/** A commit and what it is compared with: its first parent. */
export async function sidesOf(folder: string, id: string): Promise<{ from: string; to: string }> {
  const to = await commitNamed(folder, id);
  return { from: (await commitOf(folder, `${to}^1`)) ?? (await emptyTree(folder)), to };
}

export async function filesOf(folder: string, id: string): Promise<{ from: string; to: string; message: string; files: Compared[] }> {
  const { from, to: commit } = await sidesOf(folder, id);
  const message = line(await git(folder, ['-c', 'log.showSignature=false', 'log', '-n', '1', '--format=%B', commit])).trimEnd();
  return { from, to: commit, message, files: [...(await compare(folder, '', from, [commit])).values()] };
}

async function commitNamed(folder: string, id: string): Promise<string> {
  const commit = /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(id) ? await commitOf(folder, id) : null;
  if (!commit) throw new Refusal(404, 'not-found', 'There is no such commit.');
  return commit;
}

/** `half`: it stopped in the middle, and these files wait for a decision. `nothing`: all of it is here already. */
export type Went = { state: 'done' } | { state: 'half'; files: string[] } | { state: 'nothing' };

/** Applies a commit of another branch here. */
export async function pick(folder: string, id: string, atWork = nobody): Promise<Went> {
  mustRest(folder, atWork);
  return inTurn(folder, async (write) => {
    const { head } = await ready(folder);
    const commit = await commitNamed(folder, id);
    if (!head) throw new Stop({ kind: 'gone', what: 'commit', name: folder });
    if (await commitOf(folder, `${commit}^2`)) throw new Refusal(409, 'merge', 'This commit is a merge. Pick the commits it brought one by one.');
    const parent = await commitOf(folder, `${commit}^1`);
    if (!parent) throw new Refusal(409, 'first', 'This is the first commit of its branch: there is nothing to compare it with.');
    // Looked at before, because Git writes over ignored files without a word.
    const [tree] = list(await git(folder, ['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', `--merge-base=${parent}`, head, commit], { ok: [0, 1] }));
    if (tree === line(await git(folder, ['rev-parse', `${head}^{tree}`]))) return { state: 'nothing' };
    const { open, untracked } = await inTheWay(folder, tree!);
    const staged = (await changes(folder)).filter((change) => change.staged).map((change) => change.path);
    if (open.length || staged.length) throw new Stop({ kind: 'dirty', why: 'open', files: [...new Set([...open, ...staged])], folder });
    if (untracked.length) throw new Stop({ kind: 'dirty', why: 'untracked', files: untracked, folder });
    await tryFilters(folder, tree!);
    mustRest(folder, atWork);
    return went(folder, () => write(folder, ['cherry-pick', '--end-of-options', commit]), head);
  });
}

async function went(folder: string, act: () => Promise<unknown>, before: string | null): Promise<Went> {
  try {
    await act();
  } catch (error) {
    if (!(error instanceof RunError)) throw error;
    const files = (await changes(folder)).filter((change) => change.kind === 'conflict').map((change) => change.path);
    if (files.length) return { state: 'half', files };
    if ((await look(folder))?.busy) throw new Stop(error.code === 1 ? { kind: 'hook', hook: 'commit', said: error.said } : { kind: 'git', said: error.said });
    if ((await commitOf(folder, 'HEAD')) === before) throw error;
  }
  return { state: 'done' };
}

/** What is half done: which act, and the files in conflict. */
async function halfDone(folder: string): Promise<{ act: string; files: string[] }> {
  const place = await look(folder);
  if (!place) throw new Stop({ kind: 'gone', what: 'folder', name: folder });
  if (!place.busy) throw new Refusal(409, 'moved', 'Nothing is half done here any more.');
  // Patches that somebody applies from mails: both use the same folder.
  const isMail = existsSync(path.join(place.gitFolder, 'rebase-apply', 'applying'));
  return { act: isMail ? 'am' : place.busy, files: (await changes(folder)).filter((change) => change.kind === 'conflict').map((change) => change.path) };
}

/** Goes on with a merge, rebase, cherry-pick or revert. `solved`: the files in conflict that the person says are as they should be. */
export async function goOn(folder: string, solved: string[], atWork = nobody): Promise<Went> {
  mustRest(folder, atWork);
  return inTurn(folder, async (write) => {
    const { act, files } = await halfDone(folder);
    const open = files.filter((file) => !solved.includes(file) || hasMarks(path.join(folder, file)));
    if (open.length) throw new Stop({ kind: 'conflict', files: open });
    if (files.length) await write(folder, ['update-index', '--add', '--remove', '--replace', '-z', '--stdin'], { input: nul(files) });
    return went(folder, () => write(folder, [act, '--continue']), null);
  });
}

/** The marks Git puts around both sides are still in it. */
function hasMarks(file: string): boolean {
  try {
    const text = readFileSync(file, 'latin1');
    return /^<{7} /m.test(text) && /^>{7} /m.test(text);
  } catch {
    // It is gone, or a folder: that was decided.
    return false;
  }
}

/** Gives up what is half done; the folder is as before it began. */
export async function giveUp(folder: string, atWork = nobody): Promise<void> {
  mustRest(folder, atWork);
  return inTurn(folder, async (write: Write) => void (await write(folder, [(await halfDone(folder)).act, '--abort'])));
}
