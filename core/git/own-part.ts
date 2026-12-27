import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Deed } from '../store/deeds.ts';
import { knownBy } from './known.ts';
import { spelling, type Spot } from './look.ts';
import { type Entry, entriesOf, quiet } from './own-index.ts';
import { git, line } from './run.ts';
import { between, isSame, stateOf } from './states.ts';
import type { Span } from './steps.ts';
import { spansOf } from './undo.ts';
import { nameIn } from './whose.ts';

/** Work of the chat that landed here from a folder of its own, where nobody else wrote, and when. */
export type LandedSpan = Span & { until: number };

/** A file as it would stand without the work of one chat. */
export type Part = {
  /** Without all that the chat did. */
  without: Entry | null;
  /** Without what it did and nobody has committed: where discarding its lines leads. */
  back: Entry | null;
  now: Entry | null;
};

/**
 * What of these files is not the work of this chat: that of other chats, of the person, of whoever committed. Taken from the folder as it was before
 * and after each of its turns. Undefined where nobody can tell the lines apart: both wrote the same ones, another chat was seen to write the file
 * while a turn of this one ran, or a turn that wrote it was not kept.
 * shortcut: what another chat's command writes in the middle of a turn of this one counts as of this one; to be mended when acts tell of such files.
 */
export async function ownParts(spot: Spot, chatId: string, files: string[], deeds: Deed[], landed: LandedSpan[] = []): Promise<Map<string, Part | undefined>> {
  const parts = new Map<string, Part | undefined>(files.map((file) => [file, undefined]));
  if (files.length === 0) return parts;
  // Until then it worked elsewhere, and all of that is in what landed.
  const moved = Math.max(0, ...landed.map(({ until }) => until));
  const { top } = spot;
  const wanted = new Set(files);
  const [turns, { tree, head, left }, spell] = await Promise.all([spansOf(spot, chatId), stateOf(spot, { want: (file) => wanted.has(file) }), spelling(top)]);
  const spans = [...landed.toSorted((a, b) => a.until - b.until).map((span) => ({ ...span, at: 0, isAlone: true })), ...turns.filter(({ at }) => at >= moved).map((span) => ({ ...span, isAlone: false }))];
  if (spans.length === 0) return parts;
  const seen = Map.groupBy(deeds, (deed) => spell(nameIn(top, deed.path) ?? ''));
  const [present, last] = await Promise.all([entriesOf(top, tree, files), head ? entriesOf(top, head, files) : new Map<string, Entry>()]);
  // What is larger than a state holds stands in none of them.
  const isLeft = new Set([...left, ...spans.flatMap((span) => span.left ?? [])].map((one) => one.path));
  const steps = await Promise.all(spans.map(async (span) => ({ ...span, all: await betweenKept(top, span.before, span.after ?? tree) })));

  for (const file of files) {
    const timesOf = (isOwn: boolean) => (seen.get(spell(file)) ?? []).filter((one) => (one.chatId === chatId) === isOwn).flatMap(({ times = [] }) => times);
    const [own, others] = [timesOf(true), timesOf(false)];
    const wrote = steps.filter(({ all }) => all.has(file));
    const isIn = (at: number) => (span: (typeof steps)[number]) => at >= span.at && at <= (span.until ?? Infinity);
    // Where it wrote and every turn of it was kept, no change in them means that it was so before.
    if (isLeft.has(file) || (wrote.length === 0 && own.length === 0) || others.some((at) => wrote.some((span) => !span.isAlone && isIn(at)(span))) || own.some((at) => !steps.some(isIn(at)))) continue;

    const now = present.get(file) ?? null;
    let without: Entry | null | undefined = now;
    for (const { all, brought, unsure } of wrote.toReversed()) {
      const [was, is] = all.get(file)!;
      if (without === undefined || unsure?.has(file)) {
        without = undefined;
        break;
      }
      if (!(brought?.has(file) && isSame(brought.get(file), is))) without = await merged(top, is, without, was);
    }
    if (without === undefined) continue;
    const committed = last.get(file) ?? null;
    // Its own open lines are what differs from the last commit and is not of others. In a file nobody has committed that is all of it.
    const bare = committed && (await merged(top, now, committed, without));
    const back = committed === null ? without : bare === undefined ? undefined : await merged(top, bare, committed, without);
    if (back !== undefined) parts.set(file, { without, back, now });
  }
  return parts;
}

const betweenKept = (top: string, before: string, after: string): ReturnType<typeof between> => knownBy(`between ${top} ${before} ${after}`, () => between(top, before, after));
const merged = (top: string, ...sides: [base: Entry | null, one: Entry | null, other: Entry | null]): Promise<Entry | null | undefined> =>
  knownBy(`merged ${top} ${sides.map((side) => `${side?.mode} ${side?.id}`).join(' ')}`, () => mergedNow(top, ...sides));

/** Both changes to `base` in one file, undefined where they are in each other's way. */
async function mergedNow(top: string, base: Entry | null, one: Entry | null, other: Entry | null): Promise<Entry | null | undefined> {
  if (isSame(one, base) || isSame(one, other)) return other;
  if (isSame(other, base)) return one;
  // A file that is gone on one side, or a link or another repository, has no lines to put together.
  if (!base || !one || !other || [base, one, other].some(({ mode }) => !mode.startsWith('100'))) return undefined;
  const mode = one.mode === base.mode ? other.mode : one.mode;
  if (base.id === one.id || one.id === other.id) return { mode, id: other.id };
  if (base.id === other.id) return { mode, id: one.id };
  const place = mkdtempSync(path.join(tmpdir(), 'cindertrack-merge-'));
  try {
    const names = await Promise.all([one, base, other].map(async ({ id }, at) => {
      const name = path.join(place, String(at));
      writeFileSync(name, (await git(top, ['cat-file', 'blob', id])).out);
      return name;
    }));
    // The number of places where both changed the same lines; 255 for what is no text.
    const { code, out } = await git(top, ['merge-file', '-p', '-q', ...names], { ok: Array.from({ length: 256 }, (_, at) => at) });
    return code === 0 ? { mode, id: line(await git(top, ['hash-object', '-w', '--no-filters', '--stdin'], { env: quiet, input: out })) } : undefined;
  } finally {
    rmSync(place, { recursive: true, force: true });
  }
}
