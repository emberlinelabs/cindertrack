import { chmod, lstat, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { Fence } from '../../protocol/commands.ts';
import type { Holds } from '../../protocol/goals.ts';
import { isTestFile } from '../../protocol/tests-of.ts';
import { readDiff } from '../git/diff.ts';
import type { Hunk } from '../git/hunks.ts';
import { git } from '../git/run.ts';
import type { Store } from '../store/open.ts';
import type { GoalNow, Ports } from './book.ts';
import { runCheck } from './check-run.ts';
import { copyOf } from './copy.ts';
import type { Sight } from './sight.ts';
import { topOf } from './tree.ts';

/** How long one run and all the pieces may take, and how many are tried. */
const limits = { run: 90_000, pieces: 180_000, most: 24, rest: 5_000 };
export type Limits = typeof limits;

interface Piece { path: string; from: number; to: number; added: number; removed: number; /** Lines of the old side in its place; null: the file is new. */ old: [from: number, to: number] | null }

/** Changes of a file that lie more than three lines apart, each by itself. */
export function piecesOf(file: string, hunks: Hunk[]): Piece[] {
  const pieces: Piece[] = [];
  for (const { old, new: now, lines } of hunks) {
    let [before, after] = [old, now];
    let last: Piece | null = null;
    for (const line of lines) {
      if (line[0] === '\\') continue;
      if (line[0] === ' ') {
        before++;
        after++;
        continue;
      }
      if (!last || after - last.to > 4) pieces.push((last = { path: file, from: after, to: after - 1, added: 0, removed: 0, old: [before, before - 1] }));
      else [last.to, last.old![1]] = [after - 1, before - 1];
      if (line[0] === '+') {
        last.added++;
        last.to = after++;
      } else {
        last.removed++;
        last.old![1] = before++;
      }
    }
  }
  return pieces;
}

/** Bytes, so that nothing of a file is lost that is no UTF-8. */
const linesOf = (bytes: Buffer): string[] => bytes.toString('latin1').split('\n');

/** The file as it is now, but with what stood in the place of this piece. */
export const without = (now: Buffer, before: Buffer, { from, to, old }: Piece): Buffer => {
  const lines = linesOf(now);
  lines.splice(from - 1, to - from + 1, ...linesOf(before).slice(old![0] - 1, old![1]));
  return Buffer.from(lines.join('\n'), 'latin1');
};

export interface HoldsPorts extends Pick<Ports, 'store' | 'environment' | 'fence'> {
  store: Store;
  /** Where copies are made: `<data>/holds`. */
  place: string;
  /** The project has not switched it off. */
  isWanted(projectId: string): boolean;
  see(goalId: string): Promise<Sight | null>;
  goalOf(goalId: string): GoalNow;
  /** A rule of the person speaks of this command: then it is not run just to try something. */
  isRuled?(goal: GoalNow, command: string): boolean;
  limits?: Limits;
}

/** Whether the proof of a goal fails without its change, and which pieces of it no test would miss. Nothing waits for it. */
export function holdsOn({ store, environment, fence, place, isWanted, see, goalOf, isRuled = () => false, limits: most = limits }: HoldsPorts) {
  let running: { goalId: string; stop: AbortController; over: Promise<void> } | null = null;
  const waiting = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  let isClosed = false;

  const of = (goalId: string) => store.settings.get(goalId, 'holds') as Holds | null;
  const keep = (goal: GoalNow, holds: Holds | null) => store.inOne(() => {
    store.settings.set(goal.id, 'holds', holds);
    // So that whoever has it open asks again.
    store.goals.change(goal.id, { title: goal.title });
  });

  /** The last proof by tests, green and of the files as they are. */
  function proofOf(goal: GoalNow): { id: string; command: string } | null {
    const last = store.proofs.ofGoal(goal.id).findLast(({ kind, round }) => kind === 'tests' && round === goal.round);
    return last?.ok && !last.old && last.command && !isRuled(goal, last.command) ? { id: last.id, command: last.command } : null;
  }

  async function tryOut(goal: GoalNow, { id: proof, command }: { id: string; command: string }, stop: AbortSignal): Promise<void> {
    const began = Date.now();
    const sight = await see(goal.id);
    if (stop.aborted || !sight || sight.isBlind || !sight.ground || sight.own.length === 0) return;
    let holds: Holds = { proof, state: 'running', whole: null, pieces: [], took: 0 };
    const cannot = (why: NonNullable<Holds['why']>) => keep(goal, { ...holds, state: 'cannot', why, took: Date.now() - began });
    const files = sight.own.map((file) => file.path).filter((file) => !isTestFile(file));
    if (files.length === 0) return cannot('only-tests');
    keep(goal, holds);

    const top = (await topOf(goal.folder))!;
    const copy = await copyOf(top, path.join(place, goal.id), stop);
    try {
      if (stop.aborted) return keep(goal, null);
      if (copy === null) return cannot('no-copy');
      const at = path.join(copy, path.relative(top, await realpath(goal.folder)));
      const behind: Fence | undefined = fence?.(goal.leadChatId, at);
      /** Null: it was stopped, or took too long. */
      const isGreen = async (): Promise<boolean | null> => {
        const { exitCode, stopped } = await runCheck(command, { folder: at, environment: environment({ project: goal.projectId, folder: at }), limit: most.run, signal: stop, fence: behind, isLow: true });
        return stopped ? null : exitCode === 0;
      };
      /** A test may be green by chance. */
      const isGreenTwice = async () => ((await isGreen()) ? isGreen() : false);

      const now = new Map<string, Buffer | null>();
      const programs = new Set<string>();
      const before = new Map<string, { bytes: Buffer; isProgram: boolean } | null>();
      for (const file of files) {
        const full = path.join(copy, file);
        const its = await lstat(full).catch(() => null);
        const [mode] = String((await git(top, ['ls-tree', '--full-tree', sight.ground, '--', file])).out).split(' ');
        // Links and what is a repository of its own are left as they are.
        if ((its && !its.isFile()) || (mode && !mode.startsWith('100'))) continue;
        now.set(file, its && (await readFile(full)));
        if (its && its.mode & 0o100) programs.add(file);
        before.set(file, mode ? { bytes: (await git(top, ['cat-file', 'blob', '--end-of-options', `${sight.ground}:${file}`])).out, isProgram: mode === '100755' } : null);
      }
      const put = async (file: string, bytes: Buffer | null, isProgram = false) => {
        const full = path.join(copy, file);
        if (bytes === null) return rm(full, { force: true });
        await mkdir(path.dirname(full), { recursive: true });
        await writeFile(full, bytes);
        if (isProgram) await chmod(full, 0o755);
      };
      const putBack = async (file: string) => put(file, now.get(file)!, programs.has(file));
      const takeOut = async (file: string) => { const its = before.get(file)!; await put(file, its?.bytes ?? null, its?.isProgram); };
      if (now.size === 0) return cannot('no-copy');

      const first = await isGreen();
      if (stop.aborted) return keep(goal, null);
      if (first !== true) return cannot(first === null ? 'too-slow' : 'not-in-a-copy');

      for (const file of now.keys()) await takeOut(file);
      const isLoose = await isGreenTwice();
      if (stop.aborted) return keep(goal, null);
      if (isLoose === null) return cannot('too-slow');
      if (isLoose) {
        // Whether the tests look at these files at all.
        for (const [file, bytes] of now) if (bytes !== null) await put(file, Buffer.from('\u0001 )]} CinderTrack took this file away {[( \u0001\n'));
        const isBlind = await isGreen();
        if (stop.aborted) return keep(goal, null);
        if (isBlind !== false) return cannot('not-in-a-copy');
        return await end({ ...holds, whole: 'not-held' });
      }
      for (const file of now.keys()) await putBack(file);

      const parts: Piece[] = [];
      for (const [file, bytes] of now) {
        if (bytes === null || before.get(file) === null) {
          const { added, removed } = sight.own.find((one) => one.path === file)!;
          parts.push({ path: file, from: 1, to: Math.max(1, added), added, removed, old: null });
        } else parts.push(...piecesOf(file, (await readDiff(top, { path: file }, { from: sight.ground, to: null })).flatMap(({ hunks }) => hunks)));
      }
      const inOrder = parts.toSorted((a, b) => b.added + b.removed - (a.added + a.removed));
      holds = { ...holds, whole: 'held', pieces: inOrder.map(({ old, ...piece }) => ({ ...piece, held: null })) };
      keep(goal, holds);
      const end_ = Date.now() + most.pieces;
      for (const [index, piece] of inOrder.entries()) {
        if (index >= most.most || Date.now() > end_) break;
        const { path: file, old } = piece;
        if (old === null) await takeOut(file);
        else await put(file, without(now.get(file)!, before.get(file)!.bytes, piece));
        const held = await isGreenTwice();
        await putBack(file);
        if (stop.aborted) return keep(goal, null);
        holds = { ...holds, pieces: holds.pieces.map((one, place) => (place === index ? { ...one, held: held === null ? null : !held } : one)) };
        keep(goal, holds);
      }
      return await end(holds);
    } finally {
      await rm(path.join(place, goal.id), { recursive: true, force: true, maxRetries: 5 });
    }

    /** A look at the files sends a goal back to work whose own are not the same any more; of others nothing is said. */
    async function end(found: Holds): Promise<void> {
      await see(goal.id);
      keep(goal, stop.aborted || goalOf(goal.id).state !== 'ready' ? null : { ...found, state: 'done', took: Date.now() - began });
    }
  }

  function next(): void {
    clearTimeout(timer);
    if (isClosed || running || waiting.size === 0) return;
    timer = setTimeout(() => {
      const [goalId] = waiting;
      if (isClosed || running || goalId === undefined) return;
      waiting.delete(goalId);
      const goal = goalOf(goalId);
      const proof = proofOf(goal);
      if (goal.state !== 'ready' || proof === null) return next();
      const stop = new AbortController();
      const over = tryOut(goal, proof, stop.signal).catch((error) => {
        console.error(`What the tests of goal ${goalId} hold could not be tried:`, error);
        // Tried again it would fail again.
        if (!isClosed) keep(goal, { proof: proof.id, state: 'cannot', why: 'no-copy', whole: null, pieces: [], took: 0 });
      }).finally(() => {
        running = null;
        next();
      });
      running = { goalId, stop, over };
    }, most.rest).unref();
  }

  /** Whenever something of a goal has changed. */
  function look(goalId: string): void {
    const goal = store.goals.get(goalId);
    if (!goal || isClosed) return;
    if (goal.state !== 'ready') {
      waiting.delete(goalId);
      if (running?.goalId === goalId) running.stop.abort();
      return;
    }
    if (running?.goalId === goalId || waiting.has(goalId) || !isWanted(goal.projectId)) return;
    const [known, proof] = [of(goalId), proofOf(goalOf(goalId))];
    // One that a core left in the middle begins again.
    if (proof === null || (known && known.state !== 'running' && known.proof === proof.id)) return;
    waiting.add(goalId);
    next();
  }
  const deaf = store.onChange(({ goals }) => goals.forEach(look));

  return {
    /** After a start: what stands ready, and what an earlier core has left. */
    async begin(): Promise<void> {
      await rm(place, { recursive: true, force: true, maxRetries: 5 });
      for (const { id } of store.goals.list()) look(id);
    },
    /** Null: nothing is known of the files as they are. It stays when the goal has landed. */
    of({ id, state, round }: GoalNow): Holds | null {
      const known = of(id);
      const proof = store.proofs.ofGoal(id).findLast((one) => one.kind === 'tests' && one.round === round);
      return known && proof?.id === known.proof && (state === 'ready' || known.state === 'done') && !['working', 'needs-you', 'dropped'].includes(state) ? known : null;
    },
    async close(): Promise<void> {
      isClosed = true;
      deaf();
      clearTimeout(timer);
      running?.stop.abort();
      await running?.over;
    },
  };
}
