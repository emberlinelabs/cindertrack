import { z } from 'zod';

import type { StartInput } from '../../protocol/commands.ts';
import type { Item } from '../../protocol/items.ts';
import type { Chat } from '../store/chats.ts';
import type { Store } from '../store/open.ts';
import { sinceFresh } from './afresh.ts';
import { whereItWas } from './move.ts';

/** What an agent takes up when it comes back into a chat in which another one was meanwhile. */
const LeftSchema = z.object({ folder: z.string(), agentSession: z.string().nullable(), resumeFrom: z.any(), start: z.any(), model: z.string().nullable(), context: z.any(), warmUntil: z.number().nullable(), nativeGoal: z.any(), last: z.string().nullable() });
/** `since`: the row that says that the agent of now came. `heard`: the last row it knew then, null when it was new here. */
const PlaceSchema = z.object({ since: z.string(), heard: z.string().nullable(), left: z.record(z.string(), LeftSchema) });
type Place = z.infer<typeof PlaceSchema>;
const name = 'other-agent';

/** So much of what was said is told to an agent that does not remember it, the latest of it. */
const mostTold = 100_000;

const placeOf = (store: Store, chatId: string): Place | null => PlaceSchema.nullable().catch(null).parse(store.settings.get(chatId, name));
const rowOf = (store: Store, chatId: string, itemId: string | null) => (itemId === null ? undefined : store.rowsOf(chatId, [itemId])[0]);

/** The agent of `next` takes the place of the one before, within a transaction. True: it was here before and goes on with its own session. */
export function putInPlace(store: Store, chat: Chat, next: Pick<Chat, 'adapter' | 'options'>, since: string): boolean {
  const { id, adapter, folder, agentSession, resumeFrom, start, model, context, warmUntil, nativeGoal } = chat;
  const left = { ...placeOf(store, id)?.left, [adapter]: { folder, agentSession, resumeFrom, start, model, context, warmUntil, nativeGoal, last: store.olderRows(id, null, 1).items.at(-1)?.itemId ?? null } };
  const { [next.adapter]: before, ...others } = left;
  // Its session is of the folder it worked in, and holds nothing that was taken back since.
  const back = before && before.agentSession !== null && before.folder === folder && rowOf(store, id, before.last) ? before : null;
  store.stats.leaveTo(id, adapter);
  store.credits.off(id);
  store.chats.change(id, {
    ...next, agentSession: back?.agentSession ?? null, resumeFrom: back?.resumeFrom ?? null, start: back?.start ?? null, model: back?.model ?? null,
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

/** A chat came with several sessions (`parts.ts`): the one of now begins with the row `since`. */
export const cameWith = (store: Store, chatId: string, since: string): void => store.settings.set(chatId, name, { since, heard: null, left: {} } satisfies Place);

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

function textOf(rows: Item[], you: string): string | null {
  const said = rows.flatMap((row) => (row.kind === 'words' && !row.parent && row.body.text ? `${row.body.who === 'person' ? 'The person' : you}:\n${row.body.text}` : []));
  if (said.length === 0) return null;
  const all = said.join('\n\n');
  return all.length > mostTold ? `…${all.slice(-mostTold)}` : all;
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
  // Told with the first message, it stands in the session once a turn has ended with it.
  if (after.some((row) => row.kind === 'turn' && row.firstSeq > came.firstSeq && ['done', 'stopped'].includes(row.body.how))) return undefined;
  const text = textOf(after.filter(({ firstSeq }) => firstSeq < came.firstSeq), 'The other agent');
  return text === null ? undefined : `While you were away another agent went on with this conversation in your place. Files may have changed: read them again before you change them. This was said meanwhile:\n\n${text}`;
}
