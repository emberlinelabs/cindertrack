import type { Branch, BroughtBack, Deleted, KeptStep, Switched } from '../../protocol/git.ts';
import { Refusal } from '../refusal.ts';
import { clear, stageAgain } from './discard.ts';
import { changes, commitOf, count, look, ready, type Spot } from './look.ts';
import { inTheWay, tryFilters } from './merge.ts';
import { type Entry, entriesOf } from './own-index.ts';
import { git, inTurn, line, list, RunError, type Write } from './run.ts';
import { between, dropRefs, indexInfo, ours, unseen } from './states.ts';
import { blocked, carryOut, indexOf, stepOf, stepsOf } from './steps.ts';
import { Stop } from './stuck.ts';
import { worktrees } from './worktree.ts';

export type { Branch, BroughtBack, Deleted, Switched };

/** All branches, the newest work first. `search`: a part of the name. `counted`: with how each stands to its server, which Git reckons branch by branch. */
export async function listBranches(folder: string, search = '', { counted = false } = {}): Promise<Branch[]> {
  const format = ['%(refname)', '%(objectname)', '%(committerdate:unix)', '%(symref)', '%(contents:subject)', counted ? '%(upstream:track,nobracket)' : ''].join('%00');
  const [refs, places, remotes] = await Promise.all([
    git(folder, ['for-each-ref', '--sort=-committerdate', `--format=${format}`, 'refs/heads', 'refs/remotes']),
    worktrees(folder),
    git(folder, ['remote']).then(({ out }) => String(out).split('\n').filter(Boolean)),
  ]);
  const wanted = search.toLowerCase();
  return String(refs.out).split('\n').filter(Boolean).flatMap((record) => {
    const [ref = '', commit = '', at = '', symref = '', subject = '', track = ''] = record.split('\0');
    const isLocal = ref.startsWith('refs/heads/');
    const short = ref.replace(/^refs\/(heads|remotes)\//, '');
    // A server's name may itself hold a slash.
    const remote = isLocal ? null : (remotes.filter((name) => short.startsWith(`${name}/`)).sort((a, b) => b.length - a.length)[0] ?? short.split('/')[0]!);
    const name = remote === null ? short : short.slice(remote.length + 1);
    if (symref || !short.toLowerCase().includes(wanted)) return [];
    const [ahead, behind] = ['ahead', 'behind'].map((way) => Number(new RegExp(`${way} (\\d+)`).exec(track)?.[1] ?? 0));
    return [{ ref, name, remote, commit, at: Number(at) * 1000, subject, ...(ahead && { ahead }), ...(behind && { behind }), folder: (isLocal && places.find((place) => place.branch === name)?.folder) || null }];
  });
}

/** Looked at before an act and once more right before files change: the name of a chat that is at work in this folder. */
export type AtWork = (folder: string) => string | null;
const nobody: AtWork = () => null;

export function mustRest(folder: string, atWork: AtWork): void {
  const chat = atWork(folder);
  if (chat !== null) throw new Stop({ kind: 'working', chat });
}

/** Checks a branch out. `ref`: its full name; for one of a server a branch of the same name is made here, which follows it. */
export async function switchTo(folder: string, ref: string, { aside = false, atWork = nobody, now = Date.now } = {}): Promise<Switched> {
  mustRest(folder, atWork);
  return inTurn(folder, async (write) => {
    const place = await look(folder);
    if (!place || place.busy) await ready(folder);
    if (place!.head && !place!.branch && !line(await git(folder, ['for-each-ref', '--count=1', '--contains', place!.head, 'refs/heads', 'refs/remotes', 'refs/tags']))) {
      throw new Refusal(409, 'loose', 'The commit checked out here is on no branch and would be lost. Make a branch of it first.');
    }
    const target = (await listBranches(folder)).find((branch) => branch.ref === ref);
    if (!target) throw new Stop({ kind: 'gone', what: 'branch', name: ref });
    const { name } = target;
    const own = await commitOf(folder, `refs/heads/${name}`);
    const elsewhere = (await worktrees(folder)).find((one) => one.branch === name && one.folder !== folder);
    if (elsewhere) throw new Refusal(409, 'checked-out', `This branch is checked out in ${elsewhere.folder}.`);
    if (place!.branch === name) return { state: 'done', branch: name, aside: null };

    const to = own ?? target.commit;
    const blocking = async () => {
      if (!place!.head) return [];
      const { open, untracked } = await inTheWay(folder, to);
      const moving = await between(folder, place!.head, to);
      return [...new Set([...open, ...untracked, ...(await unseen(folder)).filter((file) => moving.has(file))])];
    };
    let files = await blocking();
    if (files.length && !aside) return { state: 'in-the-way', files };
    const spot = { top: folder, within: '' };
    const kept = files.length ? await putAll(write, spot, now()) : null;
    const giveBack = async () => void (kept && (await bringAll(write, spot, kept)));
    files = kept ? await blocking() : [];
    if (files.length) {
      await giveBack();
      return { state: 'in-the-way', files };
    }
    try {
      await tryFilters(folder, to).catch((error) => {
        if (place!.head) throw error;
      });
      mustRest(folder, atWork);
      await write(folder, ['-c', 'submodule.recurse=false', 'switch', '-q', '--no-guess', '--no-overwrite-ignore', ...(own ? ['--end-of-options', name] : ['--track', '-c', name, target.ref.replace(/^refs\/remotes\//, '')])]);
    } catch (error) {
      // A hook after the checkout sets the exit code too.
      if ((await look(folder))?.branch !== name) {
        await giveBack();
        throw error;
      }
    }
    return { state: 'done', branch: name, aside: kept };
  });
}

/** Makes a branch at the last commit and checks it out; no file changes. */
export function createBranch(folder: string, name: string): Promise<void> {
  return inTurn(folder, async (write) => {
    const place = await look(folder);
    if (!place || place.busy) await ready(folder);
    const checked = await git(folder, ['check-ref-format', `refs/heads/${name}`], { ok: [0, 1] });
    if (checked.code || name.startsWith('-') || name === 'HEAD') throw new Refusal(400, 'bad-name', 'Git does not take this as the name of a branch.');
    const clash = (await listBranches(folder)).find((branch) => branch.remote === null && branch.name.toLowerCase() === name.toLowerCase());
    if (clash) throw new Refusal(409, 'taken', `There is a branch ${clash.name} already.`);
    await write(folder, ['switch', '-q', '--no-track', '-c', name]);
  });
}

/** Deletes a branch of this computer. `commits`: those that are nowhere else. */
export function deleteBranch(folder: string, name: string, agreed?: string): Promise<Deleted> {
  return inTurn(folder, async (write) => {
    const tip = await commitOf(folder, `refs/heads/${name}`);
    if (!tip) throw new Stop({ kind: 'gone', what: 'branch', name });
    const place = (await worktrees(folder)).find((one) => one.branch === name);
    if (place) throw new Refusal(409, 'checked-out', `This branch is checked out in ${place.folder}.`);
    const commits = await count(folder, tip, '--not', `--exclude=${name}`, '--branches', '--tags', '--remotes');
    const aside = (await stepsOf(folder, 'aside')).filter((step) => step.branch === name);
    if ((commits || aside.length) && agreed !== tip) return { state: 'ask', tip, commits, aside: aside.length };
    await write(folder, ['branch', '-q', '-D', '--end-of-options', name]);
    await dropRefs(folder, aside.map((step) => `${ours}/aside/${step.id}`));
    return { state: 'done', was: tip };
  });
}

/** Changes that were put aside, the newest first, each with the branch they were made on. Never the person's own stashes. */
export const listAside = (folder: string): Promise<KeptStep[]> => stepsOf(folder, 'aside');

/** Puts all changes of the folder aside, also new files, or `only` those of these files; null when there are none. */
export async function putAside(folder: string, { atWork = nobody, now = Date.now, only }: { atWork?: AtWork; now?: () => number; only?: string[] } = {}): Promise<string | null> {
  mustRest(folder, atWork);
  return inTurn(folder, async (write) => {
    await ready(folder);
    mustRest(folder, atWork);
    return putAll(write, { top: folder, within: '' }, now(), only);
  });
}

async function putAll(write: Write, spot: Spot, at: number, only?: string[]): Promise<string | null> {
  const { top } = spot;
  const hidden = await unseen(top);
  if (hidden.length) throw new Refusal(409, 'hidden', `Git was told to take these files as unchanged, and they are changed: ${hidden.slice(0, 20).join(', ')}`);
  const all = (await changes(top)).filter((change) => !change.path.endsWith('/') && (!only || only.includes(change.path)));
  const index = await indexOf(top, all.map((change) => change.path));
  // A submodule has files of its own, which stay where they are.
  const rows = all.filter((change) => index.get(change.path)?.mode !== '160000').map((change) => ({ path: change.path, from: null, type: 'file' as const, conflict: change.kind === 'conflict' }));
  const once = [...new Map(rows.map((row) => [row.path, row])).values()];
  if (once.length === 0) return null;
  const done = await clear(write, spot, once, { at, what: 'aside' }, []);
  if (done.state === 'too-large') throw new Stop({ kind: 'dirty', why: 'large', files: done.files, folder: top });
  return done.state === 'done' ? done.step : null;
}

/** Brings back what was put aside, merged with what was committed since. After a conflict it is still kept. */
export async function bringAside(folder: string, id: string, { atWork = nobody } = {}): Promise<BroughtBack> {
  mustRest(folder, atWork);
  return inTurn(folder, async (write) => {
    const { branch } = await ready(folder);
    const step = await stepOf(folder, id, 'aside');
    if (!step) throw new Refusal(404, 'not-found', 'These changes are not kept any more.');
    if (step.note.branch !== branch) throw new Refusal(409, 'other-branch', `These changes were made on ${step.note.branch}.`);
    mustRest(folder, atWork);
    return bringAll(write, { top: folder, within: '' }, id);
  });
}

async function bringAll(write: Write, { top }: Spot, id: string): Promise<BroughtBack> {
  const step = (await stepOf(top, id, 'aside'))!;
  const [before] = step.parents as [string];
  const head = await commitOf(top, 'HEAD');
  const merged = head && list(await git(top, ['merge-tree', '--write-tree', '-z', '--no-messages', `--merge-base=${step.commit}`, head, before], { ok: [0, 1] })).filter(Boolean);
  const [tree, ...stages] = merged || [before];
  const targets = new Map<string, Entry | null>(head ? [...(await between(top, head, tree!))].map(([file, [, is]]) => [file, is]) : await entriesOf(top, before, step.note.files));

  const open = (await changes(top)).filter((change) => targets.has(change.path)).map((change) => change.path);
  if (open.length) throw new Stop({ kind: 'dirty', why: 'open', files: open, folder: top });
  const present = head ? await entriesOf(top, head, [...targets.keys()]) : new Map<string, Entry>();
  const inPlace = await blocked(top, present, targets);
  if (inPlace.length) throw new Stop({ kind: 'dirty', why: 'untracked', files: inPlace, folder: top });

  try {
    await carryOut(top, targets);
  } catch (error) {
    const said = error instanceof RunError ? error.said : String(error);
    await carryOut(top, new Map([...targets.keys()].map((file) => [file, present.get(file) ?? null]))).catch(() => {
      throw new Stop({ kind: 'git', said, files: [...targets.keys()], kept: step.ref });
    });
    throw new Stop({ kind: 'git', said });
  }
  if (stages.length) {
    const files = [...new Set(stages.map((record) => record.slice(record.indexOf('\t') + 1)))];
    // So Git knows that these wait for a decision, as after a merge.
    const input = indexInfo(new Map(files.map((file) => [file, null])), step.commit.length) + stages.map((record) => `${record}\0`).join('');
    await write(top, ['update-index', '-z', '--index-info'], { input });
    return { state: 'conflict', files };
  }
  if (head === step.note.head) await stageAgain(write, top, step, step.note.files);
  await dropRefs(top, [step.ref]);
  return { state: 'done' };
}

export function dropAside(folder: string, id: string): Promise<void> {
  return inTurn(folder, async () => {
    const step = await stepOf(folder, id, 'aside');
    if (step) await dropRefs(folder, [step.ref]);
  });
}

