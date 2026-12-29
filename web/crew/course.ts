import type { Item, ItemOf } from '../../protocol/items.ts';
import type { MarkState } from '../parts/mark.tsx';

type ActRow = ItemOf<'act'>;
type HelperAct = Extract<ActRow['body']['act'], { kind: 'helper' }>;
/** The act an agent called a sub agent with. */
export type Called = ActRow & { body: { act: HelperAct } };

/** One sub agent of an agent, read out of the rows of the chat it works for. */
export interface Course {
  act: Called;
  /** A turn of its own for the page to draw: what it was asked, and what it did. */
  rows: Item[];
  how: ItemOf<'turn'>['body']['how'];
  /** The turn of the chat it was called in, as far as that is here. */
  turn: ItemOf<'turn'> | null;
  /** The sub agent that called this one; null: the agent of the chat did. */
  caller: Called | null;
  /** All that were called in the same turn by the same agent, this one too. */
  beside: Called[];
  /** It is over, and its agent told nothing of how it worked. */
  isBare: boolean;
}

export const marks: Record<Course['how'], MarkState> = { running: 'working', done: 'done', failed: 'failed', lost: 'failed', stopped: 'unchecked' };
export const isCalled = (row: Item | undefined): row is Called => row?.kind === 'act' && row.body.act.kind === 'helper';

/** Null: there is none by this id among these rows. `isBehind`: it works on in the background, whatever the act says. */
export function courseOf(all: Item[], helperId: string, isBehind: boolean): Course | null {
  const byId = new Map(all.map((row) => [row.itemId, row]));
  const act = byId.get(helperId);
  if (!isCalled(act)) return null;
  const its = new Set([helperId]);
  const mine: Item[] = [];
  for (const row of all) {
    if (row.parent === null || !its.has(row.parent)) continue;
    its.add(row.itemId);
    mine.push(row.parent === helperId ? atTop(row, helperId) : row);
  }
  const turn = act.turnId === null ? undefined : byId.get(act.turnId);
  const ofChat = turn?.kind === 'turn' ? turn : null;
  const how = isBehind ? 'running' : howOf(act, ofChat);
  const said = mine.filter((row) => row.kind === 'words' && row.body.text.trim() !== '').map((row) => (row as ItemOf<'words'>).body.text.trim());
  const caller = act.parent === null ? undefined : byId.get(act.parent);
  return {
    act, how, turn: ofChat,
    rows: [...headOf(act, how, ofChat, said), ...mine, ...(how === 'done' && said.length === 0 ? endOf(act) : [])],
    caller: isCalled(caller) ? caller : null,
    beside: all.filter(isCalled).filter((row) => row.parent === act.parent && row.turnId === act.turnId),
    isBare: how !== 'running' && mine.length === 0,
  };
}

/** What was cut off with its turn was stopped if that was. */
export function howOf({ body: { state } }: Called, turn: ItemOf<'turn'> | null): Course['how'] {
  if (state === 'running') return 'running';
  if (state === 'ok') return 'done';
  if (state !== 'lost') return 'failed';
  return turn?.body.how === 'stopped' || turn?.body.how === 'running' ? 'stopped' : 'lost';
}

// The page draws a row again when it is another object, so each is made once for as long as what it is made of stays.
const tops = new WeakMap<Item, Item>();
const heads = new WeakMap<Called, { key: string; rows: Item[] }>();
const ends = new WeakMap<Called, Item[]>();

function atTop(row: Item, turnId: string): Item {
  const made = tops.get(row) ?? { ...row, parent: null, turnId };
  tops.set(row, made);
  return made;
}

function headOf(act: Called, how: Course['how'], ofChat: ItemOf<'turn'> | null, said: string[]): Item[] {
  const { act: { wish, model }, output, endedAt } = act.body;
  const why = how === 'failed' ? output?.text?.trim() : undefined;
  const error = why && why !== said.at(-1) ? { code: 'failed', text: why } : undefined;
  const slept = ofChat?.body.slept;
  const key = JSON.stringify([how, error, slept]);
  const known = heads.get(act);
  if (known?.key === key) return known.rows;
  const place = { firstSeq: act.firstSeq, lastSeq: act.lastSeq, at: act.at, parent: null };
  const used = { input: 0, cacheRead: 0, cacheWritten: 0, output: 0 };
  const rows: Item[] = [
    { ...place, itemId: act.itemId, turnId: null, kind: 'turn', body: { woken: false, endedAt: how === 'running' ? null : endedAt, how, used, ...(error && { error }), ...(model && { model }), ...(slept && { slept }) } },
    ...(wish?.trim() ? [{ ...place, itemId: `${act.itemId}:wish`, turnId: act.itemId, kind: 'words' as const, body: { who: 'person' as const, text: wish, files: [] } }] : []),
  ];
  heads.set(act, { key, rows });
  return rows;
}

/** An agent that tells nothing of the way tells at least what came of it. */
function endOf(act: Called): Item[] {
  const text = act.body.output?.text;
  if (!text?.trim()) return [];
  const { firstSeq, lastSeq, at } = act;
  const made = ends.get(act) ?? [{ itemId: `${act.itemId}:end`, firstSeq, lastSeq, at: act.body.endedAt ?? at, turnId: act.itemId, parent: null, kind: 'words', body: { who: 'agent', text, files: [] } }];
  ends.set(act, made);
  return made;
}
