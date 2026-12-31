import { z } from 'zod';

import type { StartInput } from '../../protocol/commands.ts';
import type { Item } from '../../protocol/items.ts';
import type { Chat } from '../store/chats.ts';
import type { Store } from '../store/open.ts';
import { sinceFresh } from './afresh.ts';
import { whereItWas } from './move.ts';

/** What an agent takes up when it comes back into a chat in which another one was meanwhile. */
const LeftSchema = z.object({ folder: z.string(), account: z.string().optional(), agentSession: z.string().nullable(), resumeFrom: z.any(), start: z.any(), model: z.string().nullable(), context: z.any(), warmUntil: z.number().nullable(), nativeGoal: z.any(), last: z.string().nullable() });
/** `since`: the row that says that the agent of now came. `heard`: the last row it knew then, null when it was new here. */
const PlaceSchema = z.object({ since: z.string(), heard: z.string().nullable(), left: z.record(z.string(), LeftSchema) });
type Place = z.infer<typeof PlaceSchema>;
const name = 'other-agent';

/** So much of what was said is told to an agent that does not remember it, the latest of it. */
const mostTold = 100_000;
/** So much of what the person said first stays when the rest of it is cut: that is what all the work is for. */
const mostFirst = 10_000;
/** So many of the changed files are named, the latest. */
const mostFiles = 200;

const placeOf = (store: Store, chatId: string): Place | null => PlaceSchema.nullable().catch(null).parse(store.settings.get(chatId, name));
const rowOf = (store: Store, chatId: string, itemId: string | null) => (itemId === null ? undefined : store.rowsOf(chatId, [itemId])[0]);

/**
 * Whether the model has answered in a turn that began among these rows: then what was told with its first message stands in the session. A turn that has
 * ended says nothing by itself: a command of an extension is one, and one that was stopped at once. Where it is not certain, as after an error of the
 * provider, it is told twice rather than never.
 * A command that sets the model to work goes out without what was to be told, and counts all the same: Hermes, Pi and OMP keep that until it is told.
 * shortcut: a goal of Codex's own is such a command, and Codex keeps nothing; its adapter would have to do as they do, once somebody misses it.
 */
function hasAnswered(rows: Item[]): boolean {
  const turns = new Set(rows.filter(({ kind }) => kind === 'turn').map(({ itemId }) => itemId));
  return rows.some((row) => !row.parent && row.turnId !== null && turns.has(row.turnId) && (row.kind === 'thought' || row.kind === 'act' || (row.kind === 'words' && row.body.who === 'agent')));
}

/** Whether a session knows the words that came after the seq `since`. A summary leaves them out. */
export function hasHeard(store: Store, chatId: string, since: number, upTo = Infinity): boolean {
  const rows = store.olderRows(chatId, Number.MAX_SAFE_INTEGER, 10_000).items.filter(({ firstSeq }) => firstSeq > since && firstSeq <= upTo);
  return hasAnswered(rows.slice(rows.findLastIndex(({ kind }) => kind === 'folded') + 1));
}

/** What an agent that comes back is begun with. A goal may have been opened meanwhile, of which it knows nothing, and what the other one has answered it has not heard. */
function startAgain(store: Store, { id, seq }: Chat, start: NonNullable<Chat['start']>, last: Item): Chat['start'] {
  const isUnheard = start.wordsSince !== undefined && !hasHeard(store, id, start.wordsSince, last.firstSeq);
  return { ...start, program: '', ...(isUnheard && { wordsSince: seq }) };
}

/** The agent of `next` takes the place of the one before, within a transaction. True: it was here before and goes on with its own session. */
export function putInPlace(store: Store, chat: Chat, next: Pick<Chat, 'adapter' | 'options'>, since: string): boolean {
  const { id, adapter, folder, agentSession, resumeFrom, start, model, context, warmUntil, nativeGoal } = chat;
  const place = placeOf(store, id);
  const came = rowOf(store, id, place?.since ?? null);
  // It leaves before it has heard what was said until it came: one that was here before is told from there on, a new one begins anew.
  const isBehind = came !== undefined && !hasAnswered(store.rowsAfter(id, came.firstSeq, 10_000));
  const last = (isBehind ? place!.heard : null) ?? store.olderRows(id, null, 1).items.at(-1)?.itemId ?? null;
  const its = isBehind && place!.heard === null ? null : agentSession;
  const left = { ...place?.left, [adapter]: { folder, agentSession: its, resumeFrom, start, model, context, warmUntil, nativeGoal, last, account: chat.options.account } };
  const { [next.adapter]: before, ...others } = left;
  // Its session is of the folder it worked in, and holds nothing that was taken back since.
  const lastHeard = before && rowOf(store, id, before.last);
  const back = before && before.agentSession !== null && before.folder === folder && lastHeard ? before : null;
  store.stats.leaveTo(id, adapter, chat.options.account);
  store.credits.off(id);
  store.chats.change(id, {
    // Its session lies with the account it was begun with.
    ...next, ...(back && { options: { ...next.options, account: back.account } }), agentSession: back?.agentSession ?? null, resumeFrom: back?.resumeFrom ?? null, start: back?.start ? startAgain(store, chat, back.start, lastHeard!) : null, model: back?.model ?? null,
    context: back?.context ?? null, warmUntil: back?.warmUntil ?? null, limits: null, nativeGoal: back?.nativeGoal ?? null, goesOnAt: null, goesOnTries: 0,
  });
  store.settings.set(id, name, { since, heard: back?.last ?? null, left: others } satisfies Place);
  return back !== null;
}

/** The chat was cleared: no agent that was here before goes on with what it knew, nor is the one of now told of it. */
export function forgetOthers(store: Store, chatId: string): void {
  const place = placeOf(store, chatId);
  if (place) store.settings.set(chatId, name, { ...place, heard: null, left: {} } satisfies Place);
}

/** A chat came with several sessions (`parts.ts`): the one of now begins with the row `since`. It is not new here, and may hold more than its last part. */
export const cameWith = (store: Store, chatId: string, since: string): void => store.settings.set(chatId, name, { since, heard: since, left: {} } satisfies Place);

/** Whether the session of the agent of now reaches back to this row; what was said before it came it only knows by hearsay. */
export function isOfItsTime(store: Store, chatId: string, itemId: string): boolean {
  const place = placeOf(store, chatId);
  if (!place) return true;
  const [came, row] = [rowOf(store, chatId, place.since), rowOf(store, chatId, itemId)];
  return came !== undefined && row !== undefined && row.firstSeq > came.firstSeq;
}
/** A branch is told of the same change, but the other agents have no session of it. */
export function branchPlace(store: Store, from: string, to: string): void {
  const place = placeOf(store, from);
  if (place) store.settings.set(to, name, { ...place, left: {} } satisfies Place);
}

function changedIn(rows: Item[]): string | null {
  const files = new Map<string, string>();
  for (const { path, how, from } of rows.flatMap((row) => (row.kind === 'act' && row.body.state === 'ok' && row.body.act.kind === 'change' ? row.body.act.files : []))) {
    // The latest stands last, with what was done to it last.
    files.delete(path);
    if (how === 'move' && from) files.delete(from);
    files.set(path, how === 'move' && from ? `${path} (move, before: ${from})` : how === 'delete' ? `${path} (delete)` : path);
  }
  if (files.size === 0) return null;
  const which = files.size > mostFiles ? `, the last ${mostFiles} of ${files.size}` : '';
  return `Files that were changed${which}:\n${[...files.values()].slice(-mostFiles).map((line) => `- ${line}`).join('\n')}`;
}

function textOf(rows: Item[], you: string): string | null {
  const said = rows.flatMap((row) => {
    if (row.kind !== 'words' || row.parent || (!row.body.text && row.body.files.length === 0)) return [];
    const { who, text, files } = row.body;
    const list = files.length > 0 && `Files that go with this message:\n${files.map(({ path }) => `- ${path}`).join('\n')}`;
    return { who, text: [`${who === 'person' ? 'The person' : you}:`, text, list].filter(Boolean).join('\n') };
  });
  if (said.length === 0) return null;
  return [cut(said), changedIn(rows)].filter(Boolean).join('\n\n');
}

/** The latest of it, and what the person said first where that is not among it. */
function cut(said: { who: 'person' | 'agent'; text: string }[]): string {
  const all = said.map(({ text }) => text).join('\n\n');
  const from = all.length - mostTold;
  if (from <= 0) return all;
  const index = said.findIndex(({ who }) => who === 'person');
  const begins = said.slice(0, Math.max(index, 0)).reduce((sum, { text }) => sum + text.length + 2, 0);
  if (index < 0 || begins >= from) return `…${all.slice(from)}`;
  const ends = begins + said[index]!.text.length;
  const upTo = Math.min(ends, begins + mostFirst);
  if (upTo >= from) return `${begins > 0 ? '…' : ''}${all.slice(begins)}`;
  return `${all.slice(begins, upTo)}${upTo < ends ? '…' : ''}\n\n…${all.slice(from)}`;
}

/** What the next runner has to tell its agent of this chat before the first message; undefined when it knows all of it. */
export function toldOf(store: Store, chatId: string, resume: StartInput['resume']): string | undefined {
  const place = placeOf(store, chatId);
  const all = () => store.olderRows(chatId, Number.MAX_SAFE_INTEGER, 10_000).items;
  if (!resume) {
    const { summary, rows } = sinceFresh(all());
    const text = textOf(rows, place ? 'The agent' : 'You');
    const where = whereItWas(store, chatId, store.chats.get(chatId)!.folder);
    if (summary !== null) {
      const parts = ['This conversation has begun in an earlier session, which you do not remember. It wrote down for you what you need to go on:', summary, ...(text === null ? [] : ['This was said since:', text]), ...(where ? [where] : [])];
      return parts.join('\n\n');
    }
    if (text === null) return undefined;
    return `${place ? 'This conversation was begun with another agent, and you go on in its place. Files may have changed since: read them before you rely on this.' : 'This conversation has begun already, but you do not remember it.'} This was said in it so far:\n\n${text}${where ? `\n\n${where}` : ''}`;
  }
  const [came, heard] = [rowOf(store, chatId, place?.since ?? null), rowOf(store, chatId, place?.heard ?? null)];
  if (!came || !heard) return undefined;
  const after = store.rowsAfter(chatId, heard.firstSeq, 10_000);
  if (hasAnswered(after.filter(({ firstSeq }) => firstSeq > came.firstSeq))) return undefined;
  const text = textOf(after.filter(({ firstSeq }) => firstSeq < came.firstSeq), 'The other agent');
  return text === null ? undefined : `While you were away another agent went on with this conversation in your place. Files may have changed: read them again before you change them. This was said meanwhile:\n\n${text}`;
}
