import type { Item, ItemOf } from '../../protocol/items.ts';
import type { Look } from '../../protocol/services.ts';
import { isPutForward, lookOf } from './opened.ts';
import { changedIn, helperOf, isGoal, wantedIn, isNote, subjectOf, surfaceOf, type Fold, type Part, type Turn, type Wanted } from './turns.ts';

type Words = ItemOf<'words'>;
type ActRow = ItemOf<'act'>;
type RunPart = Extract<Part, { kind: 'run' }>;
type HelperPart = Extract<Part, { kind: 'helper' }>;
type HelpersPart = Extract<Part, { kind: 'helpers' }>;

/** One line or block of the page, which is measured and drawn by itself. */
export type Entry = { id: string; turn: Turn; /** How many helpers it stands in. */ depth: number; /** It stands in the open line of many helpers. */ inGroup?: boolean } & (
  /** What the person asked: it stays at the top while its turn is read. */
  | { kind: 'head'; item: Words }
  /** The files that went with it; they go with the page. */
  | { kind: 'attached'; item: Words }
  | { kind: 'row'; item: Item; /** Its words are still being written. */ grows: boolean; /** As of its part. */ isOnWay: boolean; waits: boolean; inRun: boolean; /** So often the same was tried in vain before it. */ tries: number }
  | { kind: 'fold'; fold: Fold; isOpen: boolean }
  | { kind: 'run'; part: RunPart; isOpen: boolean }
  | { kind: 'helper'; part: HelperPart; isOpen: boolean }
  | { kind: 'helpers'; part: HelpersPart; isOpen: boolean }
  | { kind: 'goal'; item: ActRow; title: string }
  | { kind: 'surface'; surfaceId: string }
  | { kind: 'page'; item: ItemOf<'act'> }
  | { kind: 'look'; look: Look }
  /** A helper with a chat of its own. */
  | { kind: 'crew'; helperId: string; wanted?: Wanted | undefined }
  | { kind: 'woken' }
  /** From here on another model answers. */
  | { kind: 'model'; model: string }
  /** How a turn ended that did not end well. */
  | { kind: 'ended'; row: ItemOf<'turn'>; isLast: boolean }
  | { kind: 'files' }
  /** The small tools under an answer. `next`: the first row of the turn after it, up to which a new chat takes over or this one goes back; null: there is none. `isNextAsked`: it is a message of the person, whose menu has the same ways back. */
  | { kind: 'tools'; answer: Words[]; next: string | null; isNextAsked: boolean }
);

export type Opened = Readonly<Record<string, boolean>>;
/** What a person opened or closed counts; else only what went wrong and stands alone is open. */
export const isOpened = (opened: Opened, id: string, first = false): boolean => opened[id] ?? first;
/** In the place of an id: the work of all turns, what does not say otherwise for itself. */
export const allWork = '*';

/** Flattens turns to what stands on the page, one under the other. The entries of a turn in which nothing changed are the same objects again. */
export function entryReader(): (turns: Turn[], opened: Opened) => Entry[] {
  let last = new Map<string, { turn: Turn; opened: Opened; key: string; entries: Entry[] }>();
  return (turns, opened) => {
    const now: typeof last = new Map();
    let model: string | undefined;
    const all = turns.map((turn, index) => {
      const mine = turn.row?.body.model;
      // Another agent came, and the line that says so stands there already.
      if (turn.items.some(({ kind, body }) => kind === 'said' && 'more' in body)) model = undefined;
      const from = mine && model && mine !== model ? mine : null;
      model = mine ?? model;
      // No copy of all that follows, for each of them.
      const after = turns.find((one, place) => place > index && !isNote(one));
      const next = after?.items[0]?.itemId ?? null;
      const key = `${from} ${next} ${index === turns.length - 1}`;
      const known = last.get(turn.id);
      const same = known?.opened === opened && known.key === key ? entriesAgain(known.turn, turn, known.entries) : null;
      const entries = same ?? entriesOf(turn, opened, from, { next, isNextAsked: isAsked(after?.parts[0]) }, index === turns.length - 1);
      now.set(turn.id, { turn, opened, key, entries });
      return entries;
    });
    last = now;
    return all.flat();
  };
}

/** The entries of a turn that did not change, or in which only words went on (`turnReader`): then those of other rows still name the turn as it was, which differs in nothing they show. Null: it was made anew. */
function entriesAgain(before: Turn, turn: Turn, entries: Entry[]): Entry[] | null {
  if (before === turn) return entries;
  // Made anew it has a set of its own.
  if (before.waits !== turn.waits) return null;
  const changed = changedIn(before.items, turn.items);
  return entries.map((entry) => (entry.kind === 'row' && changed.has(entry.item) ? { ...entry, turn, item: changed.get(entry.item)! } : entry));
}

/** What the person wrote themselves; as the first part it heads its turn. */
const isAsked = (part: Part | undefined): part is Extract<Part, { kind: 'row' }> & { item: Words } => part?.kind === 'row' && part.item.kind === 'words' && part.item.body.who === 'person' && !part.item.body.from;

function entriesOf(turn: Turn, opened: Opened, model: string | null, after: { next: string | null; isNextAsked: boolean }, isLast: boolean): Entry[] {
  const { id, row, parts, fold } = turn;
  const entries: Entry[] = [];
  const base = { turn, depth: 0 };
  if (model) entries.push({ ...base, kind: 'model', id: `${id}:model`, model });
  if (turn.isWoken) entries.push({ ...base, kind: 'woken', id: `${id}:woken` });
  const isOpen = isOpened(opened, id, opened[allWork]);
  parts.forEach((part, index) => {
    if (fold?.at === index) entries.push({ ...base, kind: 'fold', id: `${id}:fold`, fold, isOpen });
    if (part.folds && !isOpen) return;
    if (index === 0 && isAsked(part)) {
      entries.push({ ...base, kind: 'head', id: part.id, item: part.item });
      if (part.item.body.files.length > 0) entries.push({ ...base, kind: 'attached', id: `${part.id}:attached`, item: part.item });
    } else entries.push(...entriesOfPart(part, turn, opened, 0));
  });
  if (turn.isLive) return entries;
  // Said where it ends too, though the fold over the work says it: half an answer looks like a whole one. Nobody waits for what the app began by itself.
  if (row && !row.body.folds && (row.body.error || row.body.how !== 'done')) entries.push({ ...base, kind: 'ended', id: `${id}:ended`, row, isLast });
  if (row && (turn.files.length > 0 || row.body.others)) entries.push({ ...base, kind: 'files', id: `${id}:files` });
  const answer = parts.flatMap((part) => (part.kind === 'row' && !part.isOnWay && part.item.kind === 'words' && part.item.body.who === 'agent' ? [part.item as Words] : []));
  if (row && answer.length > 0) entries.push({ ...base, kind: 'tools', id: `${id}:tools`, answer, ...after });
  return entries;
}

function entriesOfPart(part: Part, turn: Turn, opened: Opened, depth: number): Entry[] {
  const base = { turn, depth, id: part.id };
  if (part.kind === 'run') {
    const isOpen = isOpened(opened, part.id, opened[allWork]);
    return [{ ...base, kind: 'run', part, isOpen }, ...(isOpen ? part.items.map((item) => rowOf(item, turn, depth, true)) : [])];
  }
  if (part.kind === 'helper') {
    const isOpen = isOpened(opened, part.id, opened[allWork]);
    return [{ ...base, kind: 'helper', part, isOpen }, ...(isOpen ? part.inside.flatMap((inner) => entriesOfPart(inner, turn, opened, depth + 1)) : [])];
  }
  if (part.kind === 'helpers') {
    const isOpen = isOpened(opened, part.id, opened[allWork]);
    return [{ ...base, kind: 'helpers', part, isOpen }, ...(isOpen ? part.inside.flatMap((inner) => entriesOfPart(inner, turn, opened, depth)).map((entry) => ({ ...entry, inGroup: true })) : [])];
  }
  const { item } = part;
  if (isGoal(item)) return [{ ...base, kind: 'goal', item, title: String((item.body.act.input as { title?: unknown } | null)?.title ?? '') }];
  const surfaceId = surfaceOf(item);
  if (surfaceId) return [{ ...base, kind: 'surface', surfaceId }];
  const look = lookOf(item);
  if (look) return [{ ...base, kind: 'look', look }];
  if (item.kind === 'act' && isPutForward(item)) return [{ ...base, kind: 'page', item }];
  const helperId = helperOf(item);
  if (helperId) return [{ ...base, kind: 'crew', helperId, wanted: wantedIn(item) }];
  // What waits for an answer stands once: in its card, right under this.
  if (item.kind === 'ask' && item.body.state === 'open') return [];
  if (item.kind === 'act' && turn.waits.has(item.itemId)) return [];
  return [{ ...rowOf(item, turn, depth, false), id: part.id, isOnWay: part.isOnWay }];
}

function rowOf(item: Item, turn: Turn, depth: number, inRun: boolean): Extract<Entry, { kind: 'row' }> {
  const { items, isLive, waits } = turn;
  const isWords = item.kind === 'words' || item.kind === 'thought';
  const grows = isLive && isWords && item === items.at(-1);
  return { kind: 'row', id: item.itemId, turn, depth, item, grows, isOnWay: false, waits: waits.has(item.itemId), inRun, tries: item.kind === 'act' ? triesBefore(item, items) : 0 };
}

function triesBefore(row: ActRow, items: Item[]): number {
  const subject = subjectOf(row.body.act);
  let count = 0;
  for (const item of items) {
    if (item === row) break;
    // Between two tries the same thing went well: then it is no try again.
    if (item.kind === 'act' && item.parent === row.parent && subjectOf(item.body.act) === subject) count = item.body.state === 'failed' ? count + 1 : 0;
  }
  return count;
}

const guesses = new WeakMap<Entry, number>();
/** About how high it will be, until it is drawn and measured. */
export function guess(entry: Entry): number {
  const known = guesses.get(entry) ?? guessed(entry);
  guesses.set(entry, known);
  return known;
}

const width = 72;
function guessed(entry: Entry): number {
  const lines = (text: string) => text.split('\n', 400).reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / width)), 0);
  switch (entry.kind) {
    case 'head':
      return 28 + 22 * Math.min(4, lines(entry.item.body.text));
    case 'attached':
      return entry.item.body.files.filter(({ mime }) => mime.startsWith('image/')).length === 1 ? 196 : 132;
    case 'row': {
      const { item } = entry;
      if (item.kind === 'words' || item.kind === 'thought') return 12 + 24 * lines(item.body.text);
      return item.kind === 'ask' ? 72 : 32;
    }
    case 'fold':
    case 'goal':
    case 'surface':
      return 40;
    case 'look':
      return 64;
    default:
      return 32;
  }
}
