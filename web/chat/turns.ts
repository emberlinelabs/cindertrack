import type { Act } from '../../protocol/events.ts';
import type { Item, ItemOf } from '../../protocol/items.ts';
import { workedIn, type Pause } from '../../protocol/worked.ts';
import { filesOf, netOf, type ChangedFile } from './files.ts';
import { isPutForward, lookOf } from './opened.ts';
import { ownTool } from './own-tools.ts';

type ActRow = ItemOf<'act'>;
type ActOf<K extends Act['kind']> = ActRow & { body: { act: Extract<Act, { kind: K }> } };
type Words = ItemOf<'words'>;

/** One thing on the page. `folds`: it stands behind the line of its finished turn. */
export type Part = { id: string; folds: boolean } & (
  /** `isOnWay`: the agent said or thought it on the way to its answer, or to what it says now. It stands there in a quieter ink. */
  | { kind: 'row'; item: Item; isOnWay: boolean }
  /** Several acts in a row, with the answered permissions between them. */
  | {
      kind: 'run';
      items: Item[];
      /** What failed or was refused, and did not go well later. */
      failed: ActRow[];
      /** What runs right now. */
      now: ActRow | null;
    }
  | { kind: 'helper'; item: ActRow; inside: Part[] }
  /** Many helpers called one after the other, of either kind. */
  | { kind: 'helpers'; inside: Part[] }
);

/** The one line a finished turn folds its work behind. */
export interface Fold {
  /** It stands before the part with this index. */
  at: number;
  how: 'done' | 'stopped' | 'failed' | 'lost';
  took: number;
  files: number;
  /** Acts that failed or were refused, each once, without those that went well later. */
  failed: ActRow[];
}

export interface Turn {
  id: string;
  /** Null for what stands between turns, and until the row of a long turn is loaded. */
  row: ItemOf<'turn'> | null;
  /** Nobody wrote: background work of the agent began it. Without parts it is only that mark. */
  isWoken: boolean;
  isLive: boolean;
  parts: Part[];
  /** Null when nothing folds. */
  fold: Fold | null;
  files: ChangedFile[];
  /** The running acts that wait for a permission, by item id. */
  waits: ReadonlySet<string>;
  /** When nobody worked: a person was waited for, or the computer slept. */
  pauses: readonly Pause[];
  /** All rows it is made of, those of helpers too. */
  items: Item[];
}
/** What the app noted between turns, and nothing else: no turn one could go back to. */
export const isNote = ({ items }: Turn): boolean => items.every(({ kind }) => kind === 'said');

/**
 * Makes turns of the rows of a chat. The reader remembers the last ones: a turn in which nothing changed is the same object again. A chat and
 * a choice of showing thoughts each take a reader of their own.
 */
export function turnReader(showsThoughts: boolean): (rows: Item[]) => Turn[] {
  let last = new Map<string, Turn>();
  return (rows) => {
    const turns = share(rows).map((mine) => {
      const known = last.get(mine.id);
      const isSame = known?.items.length === mine.items.length && known.row === mine.row && known.items.every((item, index) => item === mine.items[index]);
      return isSame ? known : ((known && grownTurn(known, mine)) ?? build(mine, showsThoughts));
    });
    last = new Map(turns.map((turn) => [turn.id, turn]));
    return turns;
  };
}

/** The rows that are others now, by what they were; of two turns with as many rows. */
export const changedIn = (before: Item[], now: Item[]): Map<Item, Item> => new Map(before.flatMap((item, index) => (item === now[index] ? [] : [[item, now[index]!]])));

/**
 * The turn in flight in which only the agent's own words went on, as they do many times a second: all else in it stays the same object. Null: more
 * than that changed. What the words are decides nothing in it as long as there are some.
 */
function grownTurn(known: Turn, { row, items }: Share): Turn | null {
  if (!known.isLive || known.row !== row || known.items.length !== items.length) return null;
  const changed = changedIn(known.items, items);
  const isText = (item: Item) => isSaid(item) && item.parent === null && (item as Words).body.text.trim() !== '';
  for (const [before, now] of changed) if (before.itemId !== now.itemId || !isText(before) || !isText(now)) return null;
  return { ...known, items, parts: known.parts.map((part) => (part.kind === 'row' && changed.has(part.item) ? { ...part, item: changed.get(part.item)! } : part)) };
}

/** All that waits for the person's answer, the longest waiting first, those of helpers too. */
export const openAsks = (rows: Item[]): ItemOf<'ask'>[] => rows.filter((row): row is ItemOf<'ask'> => row.kind === 'ask' && row.body.state === 'open');

/** The ids of all that has to be opened before this row can be seen: a turn, a run, helpers. Null: it is not here. */
export function wayTo(turns: Turn[], itemId: string): string[] | null {
  for (const turn of turns) {
    for (const part of turn.parts) {
      const way = wayInto(part, itemId);
      if (way) return part.folds ? [turn.id, ...way] : way;
    }
  }
  return null;
}

function wayInto(part: Part, itemId: string): string[] | null {
  if (part.kind === 'run') return part.items.some((item) => item.itemId === itemId) ? [part.id] : null;
  if (part.kind !== 'helpers' && part.item.itemId === itemId) return [];
  if (part.kind === 'row') return null;
  for (const inner of part.inside) {
    const way = wayInto(inner, itemId);
    if (way) return [part.id, ...way];
  }
  return null;
}

type Share = Pick<Turn, 'id' | 'row' | 'items'>;

/** Gives every row to its turn. A row of a helper goes where the helper is; one whose helper is not loaded goes nowhere. */
function share(rows: Item[]): Share[] {
  const shares: Share[] = [];
  const byTurn = new Map<string, Share>();
  const byItem = new Map<string, Share>();
  const begin = (id: string, row: Share['row'] = null): Share => {
    const mine = { id, row, items: [] };
    shares.push(mine);
    return mine;
  };
  for (const row of rows) {
    if (row.kind === 'turn') {
      const known = byTurn.get(row.itemId);
      const before = shares.at(-1);
      const isAnswer = !row.body.woken && before && !before.row && before.items.every(({ turnId }) => turnId === null) && before.items.some(isPersons);
      // The message that began it was written before it, and keeps its place on the page.
      const mine = known ?? (isAnswer ? before : begin(row.itemId));
      mine.row = row;
      byTurn.set(row.itemId, mine);
      continue;
    }
    let mine: Share | undefined;
    if (row.parent) mine = byItem.get(row.parent);
    else if (row.turnId) {
      mine = byTurn.get(row.turnId) ?? begin(row.turnId);
      byTurn.set(row.turnId, mine);
    } else {
      const before = shares.at(-1);
      const isBetween = before && !before.row && before.items.every(({ turnId }) => turnId === null);
      // A question that comes when the turn is over is about that turn.
      mine = before && (isBetween || row.kind === 'ask') ? before : begin(row.itemId);
    }
    if (!mine) continue;
    mine.items.push(row);
    byItem.set(row.itemId, mine);
  }
  return shares;
}

function build({ id, row, items }: Share, showsThoughts: boolean): Turn {
  const children = Map.groupBy(items, (item) => item.parent);
  const own = seen(children.get(null) ?? [], showsThoughts);
  const isLive = row?.body.how === 'running';
  // What a question is about has to be in sight while it waits.
  const canFold = row !== null && !isLive && openAsks(items).length === 0;
  // Only what was done: what the agent said and thought may tell what stands nowhere else, so it stays in sight.
  const folding = new Set(canFold ? own.filter((item) => (isWork(item) ? item.body.state !== 'running' : isPermission(item))) : []);
  const parts = partsOf(own, folding, isLive ? lastSaid(own) : answersIn(own), children, showsThoughts);
  const files = netOf(filesOf(items.flatMap((item) => (item.kind === 'act' && item.body.state === 'ok' && item.body.act.kind === 'change' ? item.body.act.files : []))), row?.body.counts);
  // Right under what was asked, for the work it stands for lies between all that follows.
  const at = parts.findIndex((part) => part.kind !== 'row' || !isPersons(part.item));
  const pauses = pausesOf(row, items);
  const fold = row && row.body.how !== 'running' && parts.some((part) => part.folds) ? { at, how: row.body.how, took: tookOf(row, items, pauses), files: files.length, failed: stillFailed(own.filter(isWork)) } : null;
  return { id, row, isWoken: row?.body.woken ?? false, isLive, parts, fold, files, waits: waitingIn(items), pauses, items };
}

/** What there is to draw: no empty words, no hidden thoughts, and one list of steps in its first place with its last state. */
function seen(items: Item[], showsThoughts: boolean): Item[] {
  const lastPlan = items.findLast(isSteps);
  const firstPlan = items.find(isSteps);
  const screens = new Set<string>();
  return items.flatMap((item): Item[] => {
    const screen = surfaceOf(item) ?? helperOf(item);
    // Changed again and again in one turn it is still one line, where it first stood; so is a helper whose beginning was asked for twice.
    if (screen) return screens.has(screen) ? [] : (screens.add(screen), [item]);
    // Nobody was asked, so there is nothing to tell; what was done stands there itself.
    if (item.kind === 'ask' && item.body.passed) return [];
    if (item.kind === 'thought') return showsThoughts && item.body.text.trim() ? [item] : [];
    if (item.kind === 'words') return item.body.text.trim() || item.body.files.length > 0 ? [item] : [];
    if (isSteps(item)) return item === firstPlan ? [lastPlan!] : [];
    return [item];
  });
}

const isPersons = (item: Item) => item.kind === 'words' && item.body.who === 'person';
const isAgents = (item: Item | undefined): item is Words => item?.kind === 'words' && item.body.who === 'agent';
const isSteps = (item: Item): item is ActOf<'plan'> => item.kind === 'act' && item.body.act.kind === 'plan';
const isHelper = (item: Item): item is ActOf<'helper'> => item.kind === 'act' && item.body.act.kind === 'helper';
/** An agent opened a goal here: the line of that goal stands in its place, and does not fold. */
export const isGoal = (item: Item): item is ActOf<'other'> => item.kind === 'act' && item.body.act.kind === 'other' && item.body.state === 'ok' && ownTool('other', item.body.act.name) === 'goal_open';
const itsId = /"surface\\?":\s*\\?"([a-z0-9]{12})/;
/** The screen an agent made or changed with this act: like a goal it has a line of its own, which does not fold. Null: it is about none. */
export function surfaceOf(item: Item): string | null {
  if (item.kind !== 'act' || item.body.state === 'running') return null;
  const { act, state, output } = item.body;
  const byName = act.kind === 'other' && /^surface_(?:put|data)$/.test(ownTool('other', act.name) ?? '');
  if (!byName && !(act.kind === 'run' && /\bcindertrack surface (?:put|data)\b/.test(act.command))) return null;
  // Of a drawing with a fault the tool says no, and yet shows it: then only its answer names it.
  const answered = output?.text?.match(itsId)?.[1];
  const asked = act.kind === 'other' ? JSON.stringify(act.input)?.match(itsId)?.[1] : act.kind === 'run' ? act.command.match(/--surface[ =]['"]?([a-z0-9]{12})/)?.[1] : undefined;
  return answered ?? (state === 'ok' ? (asked ?? null) : null);
}
/** The helper an agent began with this act: a chat of its own, with a line in this place. Null: it began none, or went on with one. */
export function helperOf(item: Item): string | null {
  if (item.kind !== 'act' || item.body.state !== 'ok') return null;
  const { act, output } = item.body;
  const isStart = act.kind === 'other' ? ownTool('other', act.name) === 'helper_start' && !(act.input as { to?: unknown } | null)?.to : act.kind === 'run' && /\bcindertrack helper start\b(?!.*--to\b)/.test(act.command);
  return (isStart && output?.text?.match(/^"[^"\n]*" \(([a-z0-9]{12})\)/)?.[1]) || null;
}
/** As its agent asked for it, for as long as the person has not said yes. */
export interface Wanted {
  name: string;
  provider?: string | undefined;
  model?: string | undefined;
  task?: string | undefined;
}

/** What was asked for with it, where its beginning waits for the person's yes. */
export function wantedIn({ kind, body }: Item): Wanted | undefined {
  if (kind !== 'act') return undefined;
  const name = /^"([^"\n]*)" \([a-z0-9]{12}\) has not begun/.exec(body.output?.text ?? '')?.[1];
  const input = (body.act.kind === 'other' ? (body.act.input ?? {}) : {}) as Record<string, unknown>;
  const text = (key: string) => (typeof input[key] === 'string' ? input[key] : undefined);
  return name === undefined ? undefined : { name, provider: text('provider')?.toLowerCase(), model: text('model'), task: text('task') };
}
/** One the person said something with is no mere record of the work: their words stay in sight, as with a question. */
const isPermission = (item: Item) => item.kind === 'ask' && item.body.ask.kind === 'permission' && !hasWords(item.body);
const hasWords = ({ answer }: Extract<Item, { kind: 'ask' }>['body']) => answer?.kind === 'choice' && Boolean(answer.note);
const isWork = (item: Item): item is ActOf<Exclude<Act['kind'], 'plan' | 'helper'>> => item.kind === 'act' && !isSteps(item) && !isHelper(item) && !isGoal(item) && !surfaceOf(item) && !helperOf(item) && !isPutForward(item) && !lookOf(item);
/** A question, a plan to agree to, or a no that says what to do instead. */
const isChoice = (item: Item) => item.kind === 'ask' && !isPermission(item);

const isSaid = (item: Item) => item.kind === 'thought' || isAgents(item);
/** While an agent works only the last it said is news. */
const lastSaid = (items: Item[]): Set<Item> => new Set(items.filter(isSaid).slice(-1));

/**
 * What of a finished turn is its answer. A person comes for what was said to them, not for how it was done, and they look up when the
 * turn comes to them: at a question, at a message of their own, at a helper, a goal or a screen, which need the words that led to
 * them, and at the end. Of what was said up to each of these moments all counts that nothing later equals in length: always the last of it, and the
 * answer that stands before a short goodbye, however much was done between them.
 */
function answersIn(own: Item[]): Set<Item> {
  const answers = new Set<Item>();
  let longest = 0;
  let passage: Words[] = [];
  const weigh = () => {
    const length = passage.reduce((sum, words) => sum + linesIn(words.body.text), 0);
    if (length > longest) for (const words of passage) answers.add(words);
    longest = Math.max(longest, length);
    passage = [];
  };
  for (const item of own.toReversed()) {
    // Words with nothing done between them are one passage.
    if (isAgents(item)) passage.push(item);
    else if (item.kind !== 'thought') weigh();
    if (isChoice(item) || isPersons(item) || isHelper(item) || isGoal(item) || surfaceOf(item) || helperOf(item)) longest = 0;
  }
  weigh();
  return answers;
}

/** Lines as one reads them, 68 letters wide at most (`DESIGN.md`): a list or a table counts by its rows, and two short remarks are the same. */
const linesIn = (text: string) => Math.max(1, text.split('\n').reduce((sum, line) => sum + Math.ceil(line.trim().length / 68), 0));

/** `leads`: what the agent said that is no mere remark on its way. */
function partsOf(items: Item[], folding: Set<Item>, leads: Set<Item>, children: Map<string | null, Item[]>, showsThoughts: boolean): Part[] {
  const parts: Part[] = [];
  let group: Item[] = [];
  const flush = () => {
    const first = group.find(isWork);
    const folds = folding.has(group[0]!);
    const acts = group.filter(isWork);
    if (first && group.length > 1) parts.push({ kind: 'run', id: `run:${first.itemId}`, folds, items: group, failed: stillFailed(acts), now: acts.findLast(({ body }) => body.state === 'running') ?? null });
    else for (const item of group) parts.push({ kind: 'row', id: item.itemId, folds, item, isOnWay: false });
    group = [];
  };
  for (const item of items) {
    if (isHelper(item)) {
      flush();
      const its = seen(children.get(item.itemId) ?? [], showsThoughts);
      const inside = partsOf(its, new Set(), lastSaid(its), children, showsThoughts);
      parts.push({ kind: 'helper', id: item.itemId, folds: false, item, inside });
      continue;
    }
    const isGrouped = isWork(item) || (isPermission(item) && item.kind === 'ask' && item.body.state !== 'open');
    if (!isGrouped || (group.length > 0 && folding.has(item) !== folding.has(group[0]!))) flush();
    if (isGrouped) group.push(item);
    else parts.push({ kind: 'row', id: isSteps(item) ? `steps:${item.parent ?? item.turnId}` : item.itemId, folds: folding.has(item), item, isOnWay: isSaid(item) && !leads.has(item) });
  }
  flush();
  return helpersTogether(parts);
}

/** More than these, called one after the other, would push away what is read. */
export const mostBare = 3;

function helpersTogether(parts: Part[]): Part[] {
  const all: Part[] = [];
  let helpers: Part[] = [];
  // Asked with the first of them, whether they may begin stands under all of them.
  let asked: Part[] = [];
  const flush = () => {
    all.push(...(helpers.length > mostBare ? [{ kind: 'helpers' as const, id: `helpers:${helpers[0]!.id}`, folds: false, inside: helpers }] : helpers), ...asked);
    [helpers, asked] = [[], []];
  };
  for (const part of parts) {
    if (part.kind === 'helper' || (part.kind === 'row' && helperOf(part.item))) helpers.push(part);
    else if (part.kind === 'row' && part.item.kind === 'ask' && part.item.body.askId.startsWith('app:helpers:')) asked.push(part);
    else {
      flush();
      all.push(part);
    }
  }
  flush();
  return all;
}

const pathsOf = (act: Act): string[] => (act.kind === 'read' ? [act.path] : act.kind === 'change' ? act.files.map((file) => file.path) : []);

/** What an act is about: the same thing again is the same text. */
export function subjectOf(act: Act): string {
  switch (act.kind) {
    case 'run':
      return JSON.stringify([act.kind, act.command, act.folder]);
    case 'read':
      return JSON.stringify([act.kind, act.path]);
    case 'change':
      return JSON.stringify([act.kind, ...pathsOf(act).sort()]);
    default:
      return JSON.stringify(act);
  }
}

function covers(later: Act, act: Act): boolean {
  if (later.kind === 'change' && act.kind === 'change') return pathsOf(act).every((path) => pathsOf(later).includes(path));
  return subjectOf(later) === subjectOf(act);
}

/** Each act that failed or was refused, once, without those that went well later. */
export function stillFailed<T extends { body: Pick<ActRow['body'], 'act' | 'state' | 'output'> }>(acts: T[]): T[] {
  const failed = new Map<string, T>();
  acts.forEach((row, index) => {
    const { act, state, output } = row.body;
    if (state !== 'failed' && state !== 'refused') return;
    // Finding nothing is an answer.
    if (act.kind === 'search' && state === 'failed' && output?.exitCode === 1 && !output.text?.trim()) return;
    if (!acts.slice(index + 1).some(({ body }) => body.state === 'ok' && covers(body.act, act))) failed.set(subjectOf(act), row);
  });
  return [...failed.values()];
}

/** The end of a lost turn is when somebody noticed, which may be the next morning: it lasted until its last sign of life. */
export function tookOf(row: ItemOf<'turn'>, items: Item[], pauses: readonly Pause[]): number {
  const signs = items.filter((item) => !isPersons(item) && item.kind !== 'said').map((item) => (item.kind === 'act' && item.body.state !== 'lost' && item.body.endedAt) || item.at);
  const end = row.body.how === 'lost' || row.body.endedAt === null ? Math.max(row.at, ...signs) : row.body.endedAt;
  return workedIn(row.at, end, pauses);
}

/** An old question does not say when it was answered; then nothing is taken off for it. */
const pausesOf = (row: ItemOf<'turn'> | null, items: Item[]): Pause[] => [
  ...items.flatMap((item) => (item.kind === 'ask' ? [{ from: item.at, to: item.body.state === 'open' ? null : (item.body.answeredAt ?? item.at) }] : [])),
  ...(row?.body.slept ?? []),
];

/** shortcut: a question does not say which act it is about, so it is the running one that looks the same; exact once the row carries its id. */
function waitingIn(items: Item[]): Set<string> {
  const waits = new Set<string>();
  for (const { parent, body } of openAsks(items)) {
    if (body.ask.kind !== 'permission') continue;
    const { act } = body.ask;
    const running = items.filter((item): item is ActRow => item.kind === 'act' && item.body.state === 'running' && item.parent === parent && item.body.act.kind === act.kind);
    const mine = running.find((item) => covers(item.body.act, act)) ?? (running.length === 1 ? running[0] : undefined);
    if (mine) waits.add(mine.itemId);
  }
  return waits;
}
