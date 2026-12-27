import { lstatSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Refusal } from '../refusal.ts';
import { type Change, changes, commitOf, ready, spelling } from './look.ts';
import { nul } from './own-index.ts';
import { git, inTurn, line, list, RunError, type Write } from './run.ts';
import { Stop } from './stuck.ts';

const tooLarge = 50 * 1024 * 1024;

export type Order = {
  /** The branch the commit is for. */
  branch: string;
  message: string;
  /** New files over 50 MB that the person agreed to. */
  large: string[];
  /** Takes files as they are on disk even where another version is staged: the person has seen them in the list of changes. */
  evenStaged?: boolean;
  /** For all of a folder: the files that were proven, as a tree of Git. Nothing else is committed. */
  tree?: string | null;
};

/** Commits everything in the folder that Git does not ignore, with the person's hooks and signature. Returns what the branch is at then. */
export function commitAll(folder: string, order: Order): Promise<string> {
  return inTurn(folder, async (write) => {
    await ready(folder, order.branch);
    refuse(folder, await changes(folder), order.large);
    await write(folder, ['add', '-A']);
    if (order.tree && line(await git(folder, ['write-tree'])) !== order.tree) throw new Stop({ kind: 'unproven', files: [''] });
    const isOpen = async () => (await git(folder, ['diff', '--cached', '--quiet', '--no-ext-diff', '--ignore-submodules=none'], { ok: [0, 1] })).code === 1;
    if (await isOpen()) await commit(write, folder, order.message, isOpen);
    return headOf(folder);
  });
}

/** Commits these files as they are on disk and nothing else: what the person has changed or staged stays as it is. */
export function commitOnly(folder: string, files: string[], order: Order): Promise<string> {
  return inTurn(folder, async (write) => {
    await ready(folder, order.branch);
    const spell = await spelling(folder);
    const wanted = new Set(files.map(spell));
    const ofGoal = async () => (await changes(folder)).filter((change) => wanted.has(spell(change.path)));
    const ours = await ofGoal();
    if (ours.length === 0) {
      // Whoever has chosen them would be told of a commit that is somebody else's, with a way to take it back.
      if (order.evenStaged) throw new Refusal(409, 'moved', 'Nothing in these files is left to commit.');
      return headOf(folder);
    }
    refuse(folder, ours, order.large);
    // Twice in the list: deleted in the index, and there again as a new file.
    const twice = order.evenStaged ? [] : ours.filter((change) => (change.staged && change.open) || ours.some((other) => other !== change && other.path === change.path));
    if (twice.length) throw new Stop({ kind: 'dirty', why: 'staged', files: [...new Set(twice.map((change) => change.path))], folder });

    const lists = mkdtempSync(path.join(tmpdir(), 'cindertrack-commit-'));
    const only = (name: string, those: Change[]) => {
      const file = path.join(lists, name);
      writeFileSync(file, those.map((change) => `:(top,literal)${change.bytes}\0`).join(''), 'latin1');
      return [`--pathspec-from-file=${file}`, '--pathspec-file-nul'];
    };
    try {
      // `commit --only` builds an index of its own beside the person's, but knows only files Git has been told of.
      const fresh = ours.filter((change) => change.kind === 'untracked');
      if (fresh.length) await write(folder, ['add', ...only('fresh', fresh)]);
      try {
        await commit(write, folder, order.message, async () => (await ofGoal()).length > 0, ['--only', ...only('all', ours)]);
      } catch (error) {
        if (fresh.length) await write(folder, ['update-index', '--force-remove', '-z', '--stdin'], { input: Buffer.from(nul(fresh.map((change) => change.bytes)), 'latin1') });
        throw error;
      }
      // Where a hook rewrote a file, the person's index still has the text from before it.
      const behind = (await ofGoal()).filter((change) => change.staged);
      if (behind.length) await write(folder, ['reset', '-q', ...only('behind', behind)]);
      return headOf(folder);
    } finally {
      rmSync(lists, { recursive: true, force: true });
    }
  });
}

/** Why the last commit has to stay: others may have it already, or it holds the work of two branches. */
export async function whyStays(folder: string, commit: string): Promise<'pushed' | 'merge' | null> {
  if (line(await git(folder, ['for-each-ref', '--count=1', '--contains', commit, 'refs/remotes']))) return 'pushed';
  return (await parentsOf(folder, commit)).length > 1 ? 'merge' : null;
}

const parentsOf = async (folder: string, commit: string): Promise<string[]> => line(await git(folder, ['rev-list', '--parents', '-n', '1', commit])).split(' ').slice(1);

/** Takes back the last commit and keeps its changes, which are staged then. `commit`: the one the person saw. */
export function takeBackCommit(folder: string, commit: string): Promise<void> {
  return inTurn(folder, async (write) => {
    const { head, branch } = await ready(folder);
    if (head !== commit) throw new Refusal(409, 'moved', 'There is another commit by now.');
    const why = await whyStays(folder, commit);
    if (why === 'pushed') throw new Refusal(409, 'pushed', 'This commit is on a server already.');
    if (why === 'merge') throw new Refusal(409, 'merge', 'This commit is a merge: to take it back would mix the work of others with yours.');
    // The first commit has none before it.
    const [before] = await parentsOf(folder, commit);
    await write(folder, before ? ['reset', '-q', '--soft', before] : ['update-ref', '-d', `refs/heads/${branch}`, commit]);
  });
}

/** Those of these files that are there and that Git does not have, because it ignores them or they lie outside. */
export async function leftOut(folder: string, files: string[]): Promise<string[]> {
  if (files.length === 0) return [];
  const spell = await spelling(folder);
  const known = new Set(list(await git(folder, ['ls-files', '-z'])).map(spell));
  return files.filter((file) => !known.has(spell(file)) && lstatSync(path.join(folder, file), { throwIfNoEntry: false })?.isDirectory() === false);
}

/** Read after what is open was looked at, never before: a commit that outlived a crash may end in between. */
async function headOf(folder: string): Promise<string> {
  const head = await commitOf(folder, 'HEAD');
  if (!head) throw new Stop({ kind: 'gone', what: 'commit', name: folder });
  return head;
}

/** What a commit would not hold, or should not without a word. */
function refuse(folder: string, all: Change[], agreed: string[]): void {
  const those = (test: (change: Change) => boolean) => all.filter(test).map((change) => change.path);
  const conflicts = those((change) => change.kind === 'conflict');
  if (conflicts.length) throw new Stop({ kind: 'conflict', files: conflicts });
  const repositories = those((change) => change.inside || change.path.endsWith('/'));
  if (repositories.length) throw new Stop({ kind: 'dirty', why: 'repository', files: repositories, folder });
  const large = those((change) => change.kind === 'untracked' && !agreed.includes(change.path) && (lstatSync(path.join(folder, change.path), { throwIfNoEntry: false })?.size ?? 0) > tooLarge);
  if (large.length) throw new Stop({ kind: 'dirty', why: 'large', files: large, folder });
}

async function commit(write: Write, folder: string, message: string, isOpen: () => Promise<boolean>, what: string[] = []): Promise<void> {
  const { code, said } = await write(folder, ['commit', '-q', '--cleanup=whitespace', '-F', '-', ...what], { input: message, ok: [0, 1] });
  // Git's own failures end with 128, all but this one. With 1 it was a hook, or there is nothing left to commit.
  if (/^error: pathspec /m.test(said)) throw new RunError('git commit', 'failed', code, said);
  if (code === 1 && (await isOpen())) throw new Stop({ kind: 'hook', hook: 'commit', said });
}
