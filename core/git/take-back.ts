import { commitOf, contains, count, look } from './look.ts';
import { bringUp, type Here, stuckHere } from './merge.ts';
import { fetchTip, push, type Server, trackingRef } from './push.ts';
import { git, inTurn, line, list } from './run.ts';
import { between, commitTree, treeWith } from './states.ts';
import { Stop } from './stuck.ts';
import { untilAlone, worktrees } from './worktree.ts';

/** What one landing brought. */
export interface Work {
  /** The commit that landed, and what the work in it stands on (`groundOf`). */
  commit: string;
  ground: string;
  /** Null: all that differs between the two; else these alone, because others committed in between. */
  files: string[] | null;
}

/** Where a take-back is, for whoever goes on with it. `commit`: the one that undoes. */
export interface Backing { commit: string; pushed: boolean; touching: boolean }

const rounds = 3;
const nameOf = ({ remote, branch }: Server) => `${remote}/${branch}`;
const treeOf = async (top: string, commit: string) => line(await git(top, ['rev-parse', `${commit}^{tree}`]));

/** The commit that landed as it would be without its work, kept so that Git can merge with it. */
async function without(top: string, { commit, ground, files }: Work): Promise<string> {
  const its = files && new Set(files);
  const were = [...(await between(top, ground, commit))].filter(([file]) => !its || its.has(file)).map(([file, [was]]) => [file, was] as const);
  return commitTree(top, await treeWith(top, await treeOf(top, commit), new Map(were)), [], { at: 0 });
}

/** `tip` with all that is different from `from` in `to`. Only objects are written: no branch and no folder is touched. */
async function changed(top: string, tip: string, from: string, to: string, name?: string): Promise<string> {
  const [tree, ...conflicts] = list(await git(top, ['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', `--merge-base=${from}`, tip, to], { ok: [0, 1] })).filter(Boolean);
  if (conflicts.length > 0) throw new Stop({ kind: 'conflict', files: [...new Set(conflicts)], ...(name && { with: name }) });
  return tree!;
}

/** The tree of `tip` without the work; null: it is not there any more. */
async function undone(top: string, tip: string, work: Work, name: string): Promise<string | null> {
  const tree = await changed(top, tip, work.commit, await without(top, work), name);
  return tree === (await treeOf(top, tip)) ? null : tree;
}

/** The tree of `tip` with the work once more. */
export const redone = async (top: string, tip: string, work: Work, name?: string): Promise<string> => changed(top, tip, await without(top, work), work.commit, name);

type Place = { into: string; /** Where it is to be pushed to as well. */ server: Server | null; work: Work };

/** What taking it back would do, without asking the server; null: there is nothing to take back. `others`: commits that would be pushed along. */
export async function takesBack(top: string, { into, server, work, commits }: Place & { commits: number }): Promise<{ commits: number; others: number } | null> {
  const [here, there] = await Promise.all([commitOf(top, `refs/heads/${into}`), server && commitOf(top, trackingRef(server))]);
  const tip = here ?? there;
  if (!tip || !(await commitOf(top, work.commit)) || !(await contains(top, tip, work.commit))) return null;
  // Whether it clashes is said when it is pressed.
  const tree = await undone(top, tip, work, into).catch((error) => { if (error instanceof Stop) return ''; throw error; });
  return tree === null ? null : { commits, others: here && there ? await count(top, here, '--not', there) : 0 };
}

/** Undoes the work by one new commit on top of the branch, and pushes it where that is wanted. With a conflict nothing is touched. Null: it was not there any more. `begun`: the last note of one that was cut off. */
export async function takeBack({ top, into, server, work, message }: Place & { top: string; message: string }, tools: { note(note: Backing): Promise<void>; mustRest(folders: string[]): void }, begun?: Backing): Promise<string | null> {
  const place = await look(top);
  if (!place) throw new Stop({ kind: 'gone', what: 'folder', name: top });
  const { repository } = place;
  const mustRest = async () => tools.mustRest((await worktrees(repository)).filter(({ branch }) => branch === into).map(({ folder }) => folder));
  if (begun) await untilAlone(repository);
  else await mustRest();
  let note = begun ?? null;
  for (let round = 1; ; round++) {
    if (!note) {
      const tip = await tipOf(top, into, server);
      const tree = (await contains(top, tip, work.commit)) ? await undone(top, tip, work, into) : null;
      if (tree === null) return null;
      note = { commit: await commitOn(top, tip, tree, message), pushed: false, touching: false };
      await tools.note(note);
    }
    const { commit } = note;
    if (server && !note.pushed) {
      const { taken, said } = await push(top, commit, server);
      // It may have arrived before the line broke, or the core.
      if (!taken) {
        const there = await fetchTip(top, server, into);
        if (!there || !(await contains(top, there, commit))) {
          if (round >= rounds || !there || (await contains(top, commit, there))) throw new Stop({ kind: 'refused', said });
          note = null;
          continue;
        }
      }
      note = { ...note, pushed: true };
      await tools.note(note);
    }
    const kept: Backing = note;
    const touch = async () => {
      await tools.note({ ...kept, touching: true });
      await mustRest();
    };
    const here = await bringUp(repository, into, commit, touch, kept.touching).catch((error): Here | null => {
      if (kept.pushed) return null;
      throw error;
    });
    // What the server has counts; the folder of the person follows when they pull.
    if (!here || here.state !== 'left' || kept.pushed) return commit;
    if (here.why !== 'moved' || round >= rounds) throw new Stop(stuckHere(here, into));
    note = null;
  }
}

/** The newest commit of the branch, of both sides where it is on a server. */
async function tipOf(top: string, into: string, server: Server | null): Promise<string> {
  const there = server && (await fetchTip(top, server, into));
  const here = await commitOf(top, `refs/heads/${into}`);
  const tip = here ?? there;
  if (!tip) throw new Stop({ kind: 'gone', what: 'into', name: into });
  if (!here || !there || (await contains(top, here, there))) return tip;
  if (await contains(top, there, here)) return there;
  throw new Stop({ kind: 'refused', said: `${into} and ${nameOf(server!)} both have commits the other one lacks. Pull first.` });
}

/** By the person, and signed where they sign. */
const commitOn = (top: string, parent: string, tree: string, message: string): Promise<string> => inTurn(top, async (write) => {
  const signs = line(await git(top, ['config', '--type=bool', '--get', 'commit.gpgsign'], { ok: [0, 1] })) === 'true';
  return line(await write(top, ['-c', 'i18n.commitEncoding=UTF-8', 'commit-tree', ...(signs ? ['-S'] : []), '-p', parent, '-F', '-', tree], { input: `${message.trim()}\n` }));
});
