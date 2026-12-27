import type { Discarded } from '../../protocol/git.ts';
import { lstatSync } from 'node:fs';
import path from 'node:path';
import { type Listed, listChanges } from './changes.ts';
import { commitOf, look, type Spot, spotOf } from './look.ts';
import { type Entry, entriesOf, pathspecs, withOwnIndex } from './own-index.ts';
import { git, inTurn, line, RunError, type Write } from './run.ts';
import { dropRefs, indexInfo, isSame, ours, stateOf } from './states.ts';
import { type Agreed, blocked, type Done, goBack, indexOf, type Plan, type Step, stepOf, type StepNote, takeStep, wayBack } from './steps.ts';
import { Stop } from './stuck.ts';
import type { Part } from './own-part.ts';
import { namesOf } from './whose.ts';

export type { Discarded };

const mostKept = 200 * 1024 * 1024;

export type Chosen = { path: string; mark: string };
/**
 * Takes files back to the last commit. A new file goes; one that was only told to Git leaves Git and keeps its text. What was there is kept as
 * a step that `bringBack` takes back.
 */
export function discard(folder: string, chosen: Chosen[], { evenLost = [] as string[], now = Date.now, of }: { evenLost?: string[]; now?: () => number; of?: OfChat } = {}): Promise<Discarded> {
  return inTurn(folder, async (write) => {
    const spot = (await spotOf(folder))!;
    const { whose: { files }, parts }: Work = of ? await of.look(spot) : { whose: await listChanges(spot), parts: new Map() };
    const listed = new Map(files.map((file) => [file.path, file]));
    const changed = chosen.filter((one) => listed.get(one.path)?.mark !== one.mark).map((one) => one.path);
    if (changed.length) return { state: 'changed', files: changed };
    const rows = chosen.map((one) => listed.get(one.path)!);
    const mixed = rows.filter((row) => !of?.evenMixed.includes(row.path) && namesOf(row).some((file) => parts.has(file) && !parts.get(file))).map((row) => row.path);
    if (mixed.length) return { state: 'mixed', files: mixed };
    return clear(write, spot, rows, { at: now(), what: 'discard' }, evenLost, new Map([...parts].flatMap(([file, part]) => (part ? [[file, part.back] as const] : []))));
  });
}

type Work = { whose: { files: Listed[] }; parts: Map<string, Part | undefined> };
/** Only the lines of one chat are discarded, of its files as it is shown them. In those of `evenMixed` all goes that cannot be told from them. */
export type OfChat = { look(spot: Spot): Promise<Work>; evenMixed: string[] };

/** For `discard`, and for putting everything aside: then files that were only told to Git go as well. `back`: where a file goes that is not as in the last commit. */
export async function clear(write: Write, spot: Spot, rows: Pick<Listed, 'path' | 'from' | 'type' | 'conflict'>[], note: Pick<StepNote, 'at' | 'what'>, evenLost: string[], back = new Map<string, Entry | null>()): Promise<Discarded> {
  const { top } = spot;
  const named = (test: (row: (typeof rows)[number]) => boolean) => rows.filter(test).map((row) => row.path);
  const conflicts = named((row) => row.conflict);
  if (conflicts.length) throw new Stop({ kind: 'conflict', files: conflicts });
  const repositories = named((row) => row.type === 'repository' || row.type === 'submodule');
  if (repositories.length) throw new Stop({ kind: 'dirty', why: 'repository', files: repositories, folder: top });

  const place = await look(top);
  const files = rows.flatMap((row) => [row.path, ...(row.from ? [row.from] : [])]);
  const were = place?.head ? await entriesOf(top, place.head, files) : new Map<string, Entry>();
  const index = await indexOf(top, files);
  const renamed = new Set(rows.filter((row) => row.from).map((row) => row.path));
  // Its text stays on disk as that of a new file.
  const stays = (file: string) => note.what === 'discard' && !renamed.has(file) && !were.has(file) && index.has(file) && !back.get(file);
  const touched = files.filter((file) => !stays(file));

  const sizes = touched.map((file) => ({ file, size: sizeOf(top, file) })).sort((a, b) => a.size - b.size);
  let sum = 0;
  const lost = sizes.filter(({ size }) => (sum += size) > mostKept).map(({ file }) => file);
  if (lost.some((file) => !evenLost.includes(file))) return { state: 'too-large', files: lost, size: sum };

  const [wanted, isLost] = [new Set(files), new Set(lost)];
  const now = await stateOf(spot, { want: (file) => wanted.has(file) && !isLost.has(file), most: Infinity });
  const staged = await withOwnIndex(top, async (env) => line(await git(top, ['write-tree'], { env }))).catch((error) => {
    // In the middle of a merge the index is no tree.
    if (error instanceof RunError) return null;
    throw error;
  });
  const targets = new Map(touched.map((file) => [file, back.get(file) ?? (back.has(file) ? null : (were.get(file) ?? null))]));
  const inTheWay = await blocked(top, await entriesOf(top, now.tree, touched), targets);
  if (inTheWay.length) throw new Stop({ kind: 'dirty', why: 'untracked', files: inTheWay, folder: top });
  const step = touched.length === 0 ? null : await takeStep(spot, now, targets, { ...note, branch: place?.branch ?? null }, staged);
  const known = files.filter((file) => index.has(file) || were.has(file));
  if (known.length) await write(top, ['reset', '-q', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: pathspecs(known) });
  return { state: 'done', step, lost };
}

function sizeOf(top: string, file: string): number {
  try {
    return lstatSync(path.join(top, file)).size;
  } catch {
    return 0;
  }
}

/** Takes back an undoing or a discarding. What the list of `whatComesBack` asks about is done only for the files in `agreed.also`. */
export function bringBack(folder: string, id: string, agreed: Agreed, now = Date.now): Promise<Done> {
  return inTurn(folder, async (write) => {
    const spot = (await spotOf(folder))!;
    const step = await stepOf(spot.top, id);
    if (!step) return { state: 'changed', plan: { state: 'none', why: 'not-kept' } satisfies Plan };
    const way = await wayBack(spot, [{ before: step.parents[0]!, after: step.commit }]);
    const { chat } = step.note;
    const done = await goBack(spot, way, agreed, { at: now(), what: 'undo', branch: (await look(spot.top))?.branch ?? null, ...(chat && { chat }) });
    if (done.state === 'done' && step.note.what === 'discard') {
      await stageAgain(write, spot.top, step, done.files);
      // Only once all of it is back.
      if (done.files.length === step.note.files.length) await dropRefs(spot.top, [`${ours}/steps/${id}`]);
    }
    return done;
  });
}

/** Gives the index back what it held of these files before the step, where nobody has staged something else since. */
export async function stageAgain(write: Write, top: string, step: Step, files: string[]): Promise<void> {
  const { head, index } = step.note;
  const staged = index && (await commitOf(top, `${step.parents[0]}^${head ? 2 : 1}`));
  if (!staged) return;
  const [was, then, now] = [await entriesOf(top, staged, files), head ? await entriesOf(top, head, files) : new Map<string, Entry>(), await indexOf(top, files)];
  const again = new Map(files.filter((file) => isSame(now.get(file), then.get(file)) && !isSame(was.get(file), then.get(file))).map((file) => [file, was.get(file) ?? null]));
  if (again.size) await write(top, ['update-index', '-z', '--index-info'], { input: indexInfo(again, step.commit.length) });
}
