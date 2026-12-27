import type { KeptStep, StepNote } from '../../protocol/git.ts';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { newId } from '../../protocol/ids.ts';
import { compare } from './changes.ts';
import { spelling, type Spot } from './look.ts';
import { firstObstacle } from './merge.ts';
import { type Entry, entriesOf, nul, withOwnIndex } from './own-index.ts';
import { git, list, RunError } from './run.ts';
import { between, commitTree, dropRefs, indexInfo, isSame, type KeptRef, keptBelow, type Left, ours, setRef, type State, stateOf, treeWith } from './states.ts';
import { Stop } from './stuck.ts';

export type { StepNote };

export type Step = KeptRef<StepNote>;

export type Row = {
  path: string;
  does: 'write' | 'make' | 'delete';
  added: number | null;
  removed: number | null;
  /**
   * Null: this is the turn's own work and nobody touched it since. Otherwise the person has to say yes to this very file. `since`: it was changed
   * afterwards. `between`: also between two of these turns. `others`: another chat is known to have changed it. `unsure`: nobody saw who did.
   */
  ask: null | 'since' | 'between' | 'others' | 'unsure';
};
export type Plan =
  | { state: 'list'; rows: Row[]; left: Left[]; token: string }
  | { state: 'nothing'; left: Left[] }
  /** The way back could not be promised for these files, so nothing is begun. */
  | { state: 'refused'; why: 'submodule' | 'rules' | 'filter' | 'in-the-way'; files: string[] }
  | { state: 'none'; why: 'no-repository' | 'not-kept' };

/** One change that is to be taken back: all that is different between two states. */
export type Span = {
  before: string;
  /** Null: as the folder is now. */
  after: string | null;
  /** Nobody kept the end, so the work of somebody else may be among it: asked about, except for files the chat is known to have changed. */
  cut?: boolean;
  /** Files as a merge or another checkout brought them: not the work of this change. */
  brought?: Map<string, Entry | null>;
  /** Files of which nobody can tell whether they were brought. */
  unsure?: Set<string>;
  left?: Left[];
};
/** Files that chats are known to have changed, by their path from the top of the checkout. */
export type Known = { own: Iterable<string>; others: Iterable<string> };

export type Way = { plan: Plan; now: State; targets: Map<string, Entry | null> };

/** What taking back these spans, the oldest first, would do to the folder as it is now. */
export async function wayBack(spot: Spot, spans: Span[], known: Known = { own: [], others: [] }): Promise<Way> {
  const { top, within } = spot;
  const now = await stateOf(spot);
  const [own, others] = [new Set(known.own), new Set(known.others)];
  const left = [...new Map([...spans.flatMap((span) => span.left ?? []), ...now.left].map((one) => [one.path, one])).values()];
  const isLeft = new Set(left.map((one) => one.path));
  const found = new Map<string, { to: Entry | null; last: Entry | null; ask: Row['ask'] }>();
  for (const { before, after, cut, brought, unsure } of spans) {
    for (const [file, [was, is]] of await between(top, before, after ?? now.tree, within)) {
      if (isLeft.has(file) || (brought?.has(file) && isSame(brought.get(file), is))) continue;
      const earlier = found.get(file);
      const isUnsure = unsure?.has(file) || brought?.has(file) || (cut && !own.has(file));
      const ask = earlier?.ask ?? (earlier && !isSame(earlier.last, was) ? 'between' : isUnsure ? 'unsure' : null);
      found.set(file, { to: earlier ? earlier.to : was, last: is, ask });
    }
  }
  const present = await entriesOf(top, now.tree, [...found.keys()]);
  const targets = new Map<string, Entry | null>();
  const asks = new Map<string, Row['ask']>();
  for (const [file, { to, last, ask }] of [...found].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const is = present.get(file) ?? null;
    if (isSame(is, to)) continue;
    targets.set(file, to);
    asks.set(file, ask ?? (isSame(is, last) ? (others.has(file) ? 'others' : null) : 'since'));
  }
  const way = (plan: Plan): Way => ({ plan, now, targets });
  if (targets.size === 0) return way({ state: 'nothing', left });
  const refused = await refusal(top, present, targets);
  if (refused) return way(refused);

  const numbers = await compare(top, '', now.tree, [await treeWith(top, now.tree, targets), '--no-renames']);
  const rows = [...targets].map(([file, to]): Row => {
    const { added = null, removed = null } = numbers.get(file) ?? {};
    return { path: file, does: to === null ? 'delete' : present.has(file) ? 'write' : 'make', added, removed, ask: asks.get(file) ?? null };
  });
  const token = createHash('sha256').update(JSON.stringify([rows, [...targets], rows.map((row) => present.get(row.path))])).digest('hex');
  return way({ state: 'list', rows, left, token });
}

const rules = new Set(['.gitignore', '.gitattributes', '.gitmodules']);

async function refusal(top: string, present: Map<string, Entry>, targets: Map<string, Entry | null>): Promise<Plan | null> {
  const refuse = (why: (Plan & { state: 'refused' })['why'], files: string[]): Plan | null => (files.length ? { state: 'refused', why, files } : null);
  const files = [...targets.keys()];
  const submodules = files.filter((file) => targets.get(file)?.mode === '160000' || present.get(file)?.mode === '160000');
  const filtered: string[] = [];
  const words = list(await git(top, ['check-attr', '-z', '--stdin', 'filter'], { input: nul(files) }));
  for (let at = 0; at < words.length; at += 3) if (!['unspecified', 'unset', 'set'].includes(words[at + 2]!)) filtered.push(words[at]!);

  return (
    refuse('submodule', submodules) ??
    refuse('rules', files.filter((file) => rules.has(path.basename(file)))) ??
    refuse('filter', filtered) ??
    refuse('in-the-way', await blocked(top, present, targets))
  );
}

/** Files that cannot be written, because something stands there that is not in `present`: an ignored file, or a folder with files of its own. */
export async function blocked(top: string, present: Map<string, Entry>, targets: Map<string, Entry | null>): Promise<string[]> {
  const spell = await spelling(top);
  const going = new Set([...targets.keys()].filter((file) => targets.get(file) === null).map(spell));
  const isGoing = (file: string) => going.has(spell(file));
  return [...targets.keys()].filter((file) => {
    if (targets.get(file) === null) return false;
    const [obstacle] = firstObstacle(top, file);
    if (!obstacle || isGoing(obstacle)) return false;
    if (lstatSync(path.join(top, obstacle)).isDirectory()) return !filesIn(top, obstacle).every(isGoing);
    // Where it is known, it is written over and kept in the state from before; otherwise Git ignores it, and nobody would know.
    return !(obstacle === file && present.has(file));
  });
}

const filesIn = (top: string, folder: string): string[] =>
  readdirSync(path.join(top, folder), { withFileTypes: true, recursive: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => path.relative(top, path.join(entry.parentPath, entry.name)));

/** Goes to the targets of `way` for these files, and keeps the state from before. Only in the turn of the repository. */
export async function takeStep(spot: Spot, now: State, targets: Map<string, Entry | null>, note: Omit<StepNote, 'files' | 'head'>, index: string | null = null): Promise<string> {
  const { top } = spot;
  const full: StepNote = { ...note, files: [...targets.keys()], head: now.head, index: index !== null };
  const parents = [...(now.head ? [now.head] : []), ...(index ? [await commitTree(top, index, [], full)] : [])];
  const before = await commitTree(top, now.tree, parents, full);
  const after = await commitTree(top, await treeWith(top, now.tree, targets), [before], full);
  const ref = `${ours}/${note.what === 'aside' ? 'aside' : 'steps'}/${newId()}`;
  // Before the first file is touched: whatever happens then, this is the way back.
  await setRef(top, ref, after);
  try {
    await carryOut(top, targets);
  } catch (error) {
    const said = error instanceof RunError ? error.said : String(error);
    const were = await entriesOf(top, now.tree, full.files);
    try {
      await carryOut(top, new Map(full.files.map((file) => [file, were.get(file) ?? null])));
    } catch {
      throw new Stop({ kind: 'git', said, files: full.files, kept: ref });
    }
    await dropRefs(top, [ref]);
    throw new Stop({ kind: 'git', said });
  }
  return path.basename(ref);
}

/** Writes files as they are in Git's store, and removes those that are null, with the folders this leaves empty. */
export async function carryOut(top: string, targets: Map<string, Entry | null>): Promise<void> {
  const going = [...targets].filter(([, entry]) => entry === null).map(([file]) => file);
  for (const file of going) {
    const full = path.join(top, file);
    if (!isThere(full)) continue;
    unlinkSync(full);
    for (let folder = path.dirname(file); folder !== '.'; folder = path.dirname(folder)) {
      try {
        rmdirSync(path.join(top, folder));
      } catch {
        // Not empty.
        break;
      }
    }
  }
  const coming = new Map([...targets].filter(([, entry]) => entry !== null));
  if (coming.size === 0) return;
  await withOwnIndex(top, async (own) => {
    await git(top, ['read-tree', '--empty'], { env: own });
    await git(top, ['update-index', '-z', '--index-info'], { env: own, input: indexInfo(coming, 40) });
    await git(top, ['checkout-index', '-f', '-q', '-z', '--stdin'], { env: own, input: nul([...coming.keys()]) });
  });
}

const isThere = (full: string): boolean => {
  try {
    return !lstatSync(full).isDirectory();
  } catch {
    return false;
  }
};

export type Agreed = {
  /** Of the list the person saw. */
  token: string;
  /** Files with an `ask` that they said yes to. */
  also?: string[];
};
export type Done = { state: 'done'; step: string; files: string[] } | { state: 'changed'; plan: Plan };

/** Does what `way` lists, if that is still what the person saw. */
export async function goBack(spot: Spot, way: Way, agreed: Agreed, note: Omit<StepNote, 'files' | 'head'>): Promise<Done> {
  const { plan, now, targets } = way;
  if (plan.state !== 'list' || plan.token !== agreed.token) return { state: 'changed', plan };
  const also = new Set(agreed.also);
  const chosen = new Map(plan.rows.filter((row) => !row.ask || also.has(row.path)).map((row) => [row.path, targets.get(row.path)!]));
  if (chosen.size === 0) return { state: 'changed', plan };
  return { state: 'done', step: await takeStep(spot, now, chosen, note), files: [...chosen.keys()] };
}

/** The steps that can be taken back, the newest first. */
export async function stepsOf(top: string, what: StepNote['what']): Promise<KeptStep[]> {
  const all = await keptBelow<StepNote>(top, what === 'aside' ? `${ours}/aside` : `${ours}/steps`);
  return all.filter((step) => step.note.what === what).map((step) => ({ ...step.note, id: path.basename(step.ref), commit: step.parents[0]! })).reverse();
}

export async function stepOf(top: string, id: string, folder: 'steps' | 'aside' = 'steps'): Promise<Step | null> {
  if (!/^[a-z0-9]+$/.test(id)) return null;
  return (await keptBelow<StepNote>(top, `${ours}/${folder}/${id}`))[0] ?? null;
}

/** The entry of these files in the person's index. */
export async function indexOf(top: string, files: string[]): Promise<Map<string, Entry>> {
  const wanted = new Set(files);
  const all = new Map<string, Entry>();
  for (const record of list(await git(top, ['ls-files', '-s', '-z'], { size: 512 * 1024 * 1024 }))) {
    const at = record.indexOf('\t');
    const [mode = '', id = ''] = record.slice(0, at).split(' ');
    if (wanted.has(record.slice(at + 1))) all.set(record.slice(at + 1), { mode, id });
  }
  return all;
}
