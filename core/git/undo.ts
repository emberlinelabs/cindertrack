import { look, type Spot, spotOf } from './look.ts';
import { compare, type Compared } from './changes.ts';
import { forgetLanded } from './landed.ts';
import { type Entry, quiet } from './own-index.ts';
import { git, inTurn, list, repositoryOf, RunError } from './run.ts';
import { between, commitTree, dropRefs, isSame, type KeptRef, keptBelow, type Left, ours, refPart, setRef, stateOf } from './states.ts';
import { type Agreed, carryOut, type Done, goBack, type Known, type Plan, type Span, stepOf, type StepNote, type Way, wayBack } from './steps.ts';

/** What stands with a kept turn. Once it is over, the commit is the state after it and its first parent the one from before. */
type TurnNote = {
  /** When it began; `over`: when it ended. */
  at: number;
  over?: number;
  head: string | null;
  /** The last commit when it was over. */
  end?: string | null;
  left: Left[];
};
type Turn = KeptRef<TurnNote>;

export type Kept = { kept: true; left: Left[] } | { kept: false; why: 'no-repository' | 'time' | 'failed'; said?: string };

const minutes = 60_000;
const days = 24 * 60 * minutes;
/** Repositories that took too long, and until when they are left alone; when each was last tidied. */
const alone = new Map<string, number>();
const tidied = new Map<string, number>();

const turnsOf = (chatId: string) => `${ours}/turns/${refPart(chatId)}`;
const refOf = (chatId: string, turnId: string) => `${turnsOf(chatId)}/${refPart(turnId)}`;

/** Keeps the folder as it is before a turn begins. It never holds a turn up for long: over `budget` milliseconds the turn begins without:
 * five times what 120,000 files take on a laptop. */
export async function keep(folder: string, chatId: string, turnId: string, { budget = 3000, now = Date.now } = {}): Promise<Kept> {
  let repository = '';
  try {
    const spot = await spotOf(folder);
    if (!spot) return { kept: false, why: 'no-repository' };
    const ref = refOf(chatId, turnId);
    // Each Git costs some 10 ms, and the message waits for all of this: what can be asked at once is.
    const [its, [known]] = await Promise.all([repositoryOf(folder), keptBelow<TurnNote>(spot.top, ref)]);
    repository = its;
    if ((alone.get(repository) ?? 0) > now()) return { kept: false, why: 'time' };
    // Told again after a restart: the first state is the one from before the turn.
    if (known) return { kept: true, left: known.note.left };
    const end = performance.now() + budget;
    const { tree, head, left } = await stateOf(spot, { time: () => Math.max(1, end - performance.now()) });
    await setRef(spot.top, ref, await commitTree(spot.top, tree, head ? [head] : [], { at: now(), head, left } satisfies TurnNote));
    await tidy(spot.top, repository, now());
    return { kept: true, left };
  } catch (error) {
    if (error instanceof RunError && error.why === 'time') {
      // One wait in half an hour is little; the next may be quick, since Git then knows the files.
      alone.set(repository, now() + 30 * minutes);
      return { kept: false, why: 'time' };
    }
    return { kept: false, why: 'failed', said: error instanceof RunError ? error.said : String(error) };
  }
}

/**
 * Files that a finished turn changed: without those that a merge or another checkout brought. Null: the turn was not kept. `found` hears of them once,
 * before the state is kept: whoever watches the repository looks again when that is written.
 */
export async function turnOver(folder: string, chatId: string, turnId: string, { now = Date.now, found = async () => {} }: { now?: () => number; found?: (files: Compared[]) => Promise<void> } = {}): Promise<Compared[] | null> {
  const spot = await spotOf(folder);
  const turn = spot && (await keptBelow<TurnNote>(spot.top, refOf(chatId, turnId)))[0];
  if (!turn) return null;
  let commit = turn.commit;
  let note = turn.note;
  if (note.over === undefined) {
    const { tree, head, left } = await stateOf(spot);
    note = { ...note, over: now(), end: head, left: [...note.left, ...left] };
    commit = await commitTree(spot.top, tree, [turn.commit, ...(head ? [head] : [])], note);
  }
  const isNew = note !== turn.note;
  try {
    const files = await changedIn(spot, { ...turn, commit, parents: isNew ? [turn.commit] : turn.parents, note });
    if (isNew) await found(files);
    return files;
  } finally {
    if (isNew) await setRef(spot.top, turn.ref, commit);
  }
}

async function changedIn(spot: Spot, turn: Turn): Promise<Compared[]> {
  const { before, after, brought } = await spanOf(spot.top, turn);
  const files = await compare(spot.top, spot.within, before, [after!]);
  const isOwn = await ownWork(spot, before, after!, brought!);
  return [...files.values()].filter((file) => isOwn(file.path) || (file.from !== null && isOwn(file.from)));
}

async function ownWork(spot: Spot, before: string, after: string, brought: Map<string, Entry | null>): Promise<(file: string) => boolean> {
  const all = await between(spot.top, before, after, spot.within);
  return (file) => all.has(file) && !(brought.has(file) && isSame(brought.get(file), all.get(file)![1]));
}

/** What putting the files back to before this turn would do: it takes back this turn and all later ones of the chat. Nothing is changed. */
export async function whatUndoDoes(folder: string, chatId: string, turnId: string, known?: Known): Promise<Plan> {
  return (await wayOf(await spotOf(folder), chatId, turnId, known)).plan;
}

/** Puts the files back. What the list asks about is done only for the files in `agreed.also`. Branches, commits and what is staged stay. */
export async function undo(folder: string, chatId: string, turnId: string, agreed: Agreed, known?: Known, now = Date.now): Promise<Done> {
  return inTurn(folder, async () => {
    const spot = (await spotOf(folder))!;
    const way = await wayOf(spot, chatId, turnId, known);
    if (!('now' in way)) return { state: 'changed', plan: way.plan };
    return goBack(spot, way, agreed, { at: now(), what: 'undo', branch: (await look(spot.top))?.branch ?? null, chat: refPart(chatId) });
  });
}

/** The folder as it was before this turn, also while it runs; null where that was not kept. `state` is a commit, `head` the last one of the person's then. */
export async function beforeTurn(folder: string, chatId: string, turnId: string): Promise<{ state: string; head: string | null; at: number; left: Left[] } | null> {
  const [turn] = await keptBelow<TurnNote>(folder, refOf(chatId, turnId));
  return turn ? { state: beganAt(turn), head: turn.note.head, at: turn.note.at, left: turn.note.left } : null;
}

/** Gives an untouched checkout of the same repository the files of such a state, not committed, on the commit they stood on. */
export async function layOut(folder: string, { state, head }: { state: string; head: string | null }): Promise<void> {
  await inTurn(folder, async (write) => {
    const { top } = (await spotOf(folder))!;
    if (head) await write(top, ['reset', '-q', '--hard', head]);
    await carryOut(top, new Map([...(await between(top, 'HEAD', state))].map(([file, [, then]]) => [file, then])));
  });
}

/** What taking back a step would do, such as an undoing or a discarding. */
export async function whatComesBack(folder: string, step: string): Promise<Plan> {
  const spot = await spotOf(folder);
  const kept = spot && (await stepOf(spot.top, step));
  return kept ? (await wayBack(spot, [{ before: kept.parents[0]!, after: kept.commit }])).plan : { state: 'none', why: spot ? 'not-kept' : 'no-repository' };
}

async function wayOf(spot: Spot | null, chatId: string, turnId: string, known?: Known): Promise<Way | { plan: Plan }> {
  if (!spot) return { plan: { state: 'none', why: 'no-repository' } };
  const turns = await keptBelow<TurnNote>(spot.top, turnsOf(chatId));
  const first = turns.findIndex((turn) => turn.ref === refOf(chatId, turnId));
  if (first < 0) return { plan: { state: 'none', why: 'not-kept' } };
  return wayBack(spot, await spansFrom(spot, chatId, turns.slice(first)), known);
}

/** A span with when it began and when it was over; null: it runs, or nobody knows. */
type Timed = Span & { at: number; until: number | null };
/** All that is kept of what a chat did to the files, the oldest first. */
export const spansOf = async (spot: Spot, chatId: string): Promise<Timed[]> => spansFrom(spot, chatId, await keptBelow<TurnNote>(spot.top, turnsOf(chatId)));

async function spansFrom(spot: Spot, chatId: string, turns: Turn[]): Promise<Timed[]> {
  if (turns.length === 0) return [];
  // What was put back since belongs to it, or a later turn on the same file would look like somebody else's work.
  const chat = refPart(chatId);
  const steps = (await keptBelow<StepNote>(spot.top, `${ours}/steps`)).filter((step) => step.note.chat === chat && step.note.at >= turns[0]!.note.at);
  const spans: Timed[] = steps.map((step) => ({ at: step.note.at, until: step.note.at, before: step.parents[0]!, after: step.commit }));
  for (const [at, turn] of turns.entries()) {
    const span = await spanOf(spot.top, turn);
    // One that was cut off went at most as far as to where the next one began.
    const next = turns[at + 1];
    spans.push({ at: turn.note.at, until: turn.note.over ?? next?.note.at ?? null, ...span, after: span.after ?? (next ? beganAt(next) : null) });
  }
  return spans.sort((a, b) => a.at - b.at);
}

const beganAt = ({ commit, parents, note }: Turn): string => (note.over === undefined ? commit : parents[0]!);

async function spanOf(top: string, { commit, parents, note }: Turn): Promise<Span> {
  if (note.over === undefined) return { before: commit, after: null, cut: true, left: note.left };
  return { before: parents[0]!, after: commit, left: note.left, ...(await broughtIn(top, note.head, note.end ?? null)) };
}

/** Commits made in this checkout; every other move of it brings the work of somebody else, or an older one. */
const madeHere = /^(commit|revert|cherry-pick|am)\b/;

/** The files that merges, pulls and checkouts wrote while the last commit went from one to the other, by Git's own record of this checkout. */
async function broughtIn(top: string, from: string | null, to: string | null): Promise<{ brought: Map<string, Entry | null>; unsure: Set<string> }> {
  const brought = new Map<string, Entry | null>();
  if (!from || !to || from === to) return { brought, unsure: new Set() };
  const moves = list(await git(top, ['-c', 'log.showSignature=false', 'log', '-z', '-g', '-n', '1000', '--format=%H %gs', 'HEAD', '--'], { ok: [0, 128] }))
    .map((record) => ({ commit: record.slice(0, record.indexOf(' ')), how: record.slice(record.indexOf(' ') + 1) }));
  const end = moves.findIndex((move) => move.commit === to);
  const begin = moves.findIndex((move, at) => at > end && move.commit === from);
  if (end < 0 || begin < 0) return { brought, unsure: new Set((await between(top, from, to)).keys()) };
  for (let at = begin - 1; at >= end; at--) {
    const { commit, how } = moves[at]!;
    const isMerge = /^commit \(merge\)/.test(how);
    if (madeHere.test(how) && !isMerge) continue;
    // Where a conflict was solved, the file is like neither side: that is work done here.
    const solved = new Set(isMerge ? list(await git(top, ['diff-tree', '-r', '-c', '-z', '--name-only', '--no-commit-id', commit])) : []);
    for (const [file, [, now]] of await between(top, moves[at + 1]!.commit, commit)) if (!solved.has(file)) brought.set(file, now);
  }
  return { brought, unsure: new Set() };
}

/** Lets go of what is kept of a chat, or of one turn that never began. `folder`: any checkout of the repository. */
export async function forget(folder: string, chatId: string, turnId?: string): Promise<void> {
  const spot = await spotOf(folder);
  if (!spot) return;
  if (turnId !== undefined) return dropRefs(spot.top, (await keptBelow(spot.top, refOf(chatId, turnId))).map((turn) => turn.ref));
  const steps = (await keptBelow<StepNote>(spot.top, `${ours}/steps`)).filter((step) => step.note.chat === refPart(chatId));
  await dropRefs(spot.top, [...(await keptBelow(spot.top, turnsOf(chatId))), ...steps].map((one) => one.ref));
  await forgetLanded(spot.top, chatId);
}

/** After 30 days a state goes, as Git itself forgets what nothing points at any more; looked at once a day. What a person put aside stays until they take it. */
async function tidy(top: string, repository: string, now: number): Promise<void> {
  if ((tidied.get(repository) ?? 0) > now - days) return;
  tidied.set(repository, now);
  const all = [...(await keptBelow<TurnNote>(top, `${ours}/turns`)), ...(await keptBelow<{ at: number; over?: number }>(top, `${ours}/steps`))];
  await dropRefs(top, all.filter(({ note }) => (note.over ?? note.at) < now - 30 * days).map((one) => one.ref));
  // Nobody waits for it, and without it all works on.
  void pack(top).catch(() => {});
}

/** With more loose files than this the states of turns take 4 KB for each of a few hundred bytes. */
const mostLoose = 1000;
/**
 * Git packs by itself after a commit or a fetch of the person, but where only agents work that never comes: 17 KB a turn, for ever. This task
 * puts loose files into a pack and takes away nothing that is not in one: also what the person has lost sight of stays as findable as it was.
 */
async function pack(top: string): Promise<void> {
  if (Number.parseInt(String((await git(top, ['count-objects'])).out)) <= mostLoose) return;
  await git(top, ['maintenance', 'run', '--task=loose-objects', '--quiet'], { env: quiet, time: 10 * minutes });
  await git(top, ['prune-packed', '--quiet'], { env: quiet, time: 10 * minutes });
}

