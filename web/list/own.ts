import type { Action, ChatLine, IssueOfChat } from '../../protocol/wire.ts';
import { newId } from '../../protocol/ids.ts';
import { z } from 'zod';
import { idBeside } from '../../protocol/machines.ts';
import { act } from '../live/act.ts';
import { ask } from '../live/ask.ts';
import { Refused } from '../live/connection.ts';
import { here } from '../live/here.ts';
import { isUnderWay } from '../crew/state.ts';
import { stopHelpers } from '../crew/helpers.ts';
import { copy } from '../parts/copy-text.ts';
import { facts, said, t } from '../words/words.ts';
import { besideChat, runQuick } from '../shells/quick.ts';
import { go } from '../frame/place.ts';
import { clockOf } from './times.ts';
import { leaveUnseen } from './unseen.ts';
import { dropOf, failed, tell } from './way-back.ts';

/** The chats the person has just changed by hand: they go to their place also while the pointer holds the list still. */
export const own = new Set<string>();

const chatOf = (id: string) => here().store.chat(id);

/** False: it was refused, and the person has been told why. */
async function tried(...actions: Action[]): Promise<boolean> {
  try {
    for (const action of actions) if ('chatId' in action) own.add(action.chatId);
    await Promise.all(actions.map((action) => act(action)));
    return true;
  } catch (error) {
    tell(() => failed(error));
    return false;
  }
}

/** Something its agent left running: a command, or a helper without a chat. */
export const stopInBackground = (chatId: string, backgroundId: string): Promise<void> =>
  act({ type: 'stop-background', chatId, backgroundId }).catch((error: Error) => tell(() => t('box.notDone', { reason: error.message })));

/** Folders beside its own that its agent may work in too. */
export const setFolders = (chatId: string, folders: string[]) => tried({ type: 'folders', chatId, folders });
/** Into another project, where its agent begins anew with what was said. */
export const move = (chatId: string, projectId: string) => tried({ type: 'move', chatId, projectId });
/** Its agent writes down what is needed, and a new session goes on with that. */
export const afresh = (chatId: string) => tried({ type: 'fresh', chatId });
/** Whether this chat may be folded before its cache goes cold. */
export const foldEarly = (chatId: string, on: boolean) => tried({ type: 'fold-early', chatId, on });

/** Ties the chat to an issue, or takes the link away; what was there before can be had back. */
export async function tieTo(chatId: string, issue: IssueOfChat | null): Promise<void> {
  const before = chatOf(chatId)?.issue ?? null;
  if (!(await tried({ type: 'issue', chatId, issue }))) return;
  tell(() => (issue ? t('change.issues.tied', { number: `#${issue.number}` }) : t('change.issues.untied', { number: `#${before?.number}` })), () => act({ type: 'issue', chatId, issue: before }), undefined, [chatId]);
}

/** Whether it rings; what is new in it is marked in the list all the same. */
export async function mute(chatId: string, muted: boolean): Promise<void> {
  const chat = chatOf(chatId);
  if (!chat || !(await tried({ type: 'mute', chatId, muted }))) return;
  tell(() => t(muted ? 'list.quiet.muted' : 'list.quiet.unmuted', { title: chat.title }), () => act({ type: 'mute', chatId, muted: !muted }), undefined, [chatId]);
}

const sessionOf = (chatId: string) => ask(z.object({ session: z.string().nullable(), hasMore: z.boolean(), /** The line for a copy, where it is not the one of the agent; `{session}` stands in it too. */ copy: z.string().nullish() }), `/api/chats/${encodeURIComponent(chatId)}/session`);

/**
 * Opens the agent's own program in a terminal beside the chat, on a copy of the conversation (`Abilities.copyInTerminal`). Never on the same one: a program that has
 * it open does not hear what is written into it from here. What is said there comes back as a chat begun in a terminal, which can be taken over.
 */
export async function copyIntoTerminal({ id: chatId, projectId }: ChatLine, line: string): Promise<void> {
  try {
    const { session, hasMore, copy: its } = await sessionOf(chatId);
    // It goes into a line of a shell.
    if (session === null || !/^[\w-]+$/.test(session)) return tell(() => t('list.quiet.sessionNone'));
    if (hasMore) return tell(() => t('list.quiet.sessionMore'));
    runQuick({ projectId, chatId }, { name: t('list.quiet.terminalName'), line: (its ?? line).replace('{session}', session), own: true });
    tell(() => t('list.quiet.terminalTells'));
  } catch (error) {
    tell(() => failed(error));
  }
}

/** Opens the agent's own program beside the chat, on this very conversation (`Abilities.sharesTerminal`), or closes it: the chat goes on either way. */
export async function shareTerminal(chatId: string, on: boolean): Promise<void> {
  if ((await tried({ type: 'terminal', chatId, on })) && on) go({ view: 'terminal', chatId, path: besideChat });
}

/** The id its agent knows the conversation by, to take it up in the agent's own program. */
export async function copySession(chatId: string): Promise<void> {
  try {
    const { session } = await sessionOf(chatId);
    if (session === null) return tell(() => t('list.quiet.sessionNone'));
    const isThere = await copy(session);
    tell(() => t(isThere ? 'list.quiet.sessionDone' : 'list.notCopied'));
  } catch (error) {
    tell(() => failed(error));
  }
}

/** What goes with a chat: all it has begun, but not what still works. */
export function belowOf(chatId: string): ChatLine[] {
  const { chats } = here().store.lists();
  const found = new Set([chatId]);
  // A set also gives what is added while it is walked.
  for (const id of found) for (const chat of chats) if (chat.parentChatId === id) found.add(chat.id);
  found.delete(chatId);
  return chats.filter(({ id }) => found.has(id));
}

/** What is lost with these chats beside themselves, in words; empty: nothing. */
export function lostWith(chatIds: string[]): string {
  const below = new Set(chatIds.flatMap((id) => belowOf(id).map((helper) => helper.id)));
  for (const id of chatIds) below.delete(id);
  const goals = here().store.lists().goals.filter(({ leadChatId }) => chatIds.includes(leadChatId) || below.has(leadChatId));
  return facts(below.size > 0 && t('list.helpers', { count: below.size }), goals.length > 0 && t('list.goals', { count: goals.length }));
}

/** Those begun for this chat that are not through: while there are any, it cannot be put away. */
export const helpersAtWork = (chatId: string): ChatLine[] => here().store.lists().chats.filter((chat) => chat.parentChatId === chatId && isUnderWay(chat));

/** Stops them, and puts the chat away once all have ended; not if the person thinks better of it meanwhile. */
export async function stopAndArchive(chatId: string, unless: AbortSignal): Promise<void> {
  try {
    await stopHelpers(chatId);
  } catch (error) {
    return tell(() => failed(error));
  }
  const { store } = here();
  await new Promise<void>((resolve) => {
    const look = () => {
      if (helpersAtWork(chatId).length > 0 && !unless.aborted) return;
      off();
      resolve();
    };
    const off = store.subscribe(look);
    unless.addEventListener('abort', look);
    look();
  });
  if (!unless.aborted) await archive(chatId);
}

export async function pin(chatId: string, pinned: boolean): Promise<void> {
  const chat = chatOf(chatId);
  if (!chat || !(await tried({ type: 'pin', chatId, pinned }))) return;
  tell(() => t(pinned ? 'list.did.pin' : 'list.did.unpin', { title: chat.title }), () => act({ type: 'pin', chatId, pinned: !pinned }), undefined, [chatId]);
}

export async function rename(chatId: string, title: string): Promise<void> {
  const chat = chatOf(chatId);
  const next = title.replace(/\s+/g, ' ').trim();
  if (!chat || next === '' || next === chat.title || !(await tried({ type: 'name', chatId, title: next }))) return;
  tell(() => t('list.did.rename', { title: next }), () => act({ type: 'name', chatId, title: chat.title }), undefined, [chatId]);
}

/** Asks an agent for a name, which takes a few seconds; the one before can be had back. */
export async function nameAnew(chatId: string): Promise<void> {
  const chat = chatOf(chatId);
  if (!chat) return;
  try {
    const { title } = await ask(z.object({ title: z.string() }), `/api/chats/${encodeURIComponent(chatId)}/name-anew`, { method: 'POST' });
    tell(() => t('crew.rename.done', { title }), () => act({ type: 'name', chatId, title: chat.title }), undefined, [chatId]);
  } catch (error) {
    const { code } = error as Partial<Refused>;
    tell(() => (code === 'cannot' ? t('crew.rename.cannot') : code === 'unnamed' ? t('crew.rename.none', { reason: said((error as Error).message) }) : failed(error)));
  }
}

/** Its helpers that rest go along: alone they would come up as chats of their own. */
export async function archive(chatId: string): Promise<void> {
  const chat = chatOf(chatId);
  if (!chat || !(await tried({ type: 'archive', chatId, archived: true }))) return;
  const helpers = belowOf(chatId).filter((one) => one.archivedAt === null && one.state !== 'working' && one.state !== 'asking' && one.background.length === 0);
  await tried(...helpers.map(({ id }) => ({ type: 'archive', chatId: id, archived: true }) as const));
  // One that was deleted meanwhile stays gone.
  const back = () => Promise.all([chatId, ...helpers.map(({ id }) => id)].filter(chatOf).map((id) => act({ type: 'archive', chatId: id, archived: false }))).then(() => {});
  tell((count) => (count === 1 ? t('list.did.archiveOne', { title: chat.title }) : t('list.did.archive', { count })), back, 'archive', [chatId]);
}

export async function restore(chatId: string): Promise<void> {
  const chat = chatOf(chatId);
  if (!chat) return;
  // Those that were put away with it, not those that had been put away before.
  const helpers = belowOf(chatId).filter((one) => one.archivedAt !== null && one.archivedAt >= chat.archivedAt!);
  const all = [chatId, ...helpers.map(({ id }) => id)];
  const to = (archived: boolean) => all.map((id) => ({ type: 'archive', chatId: id, archived }) as const);
  if (await tried(...to(false))) tell(() => t('list.did.restore', { title: chat.title }), () => Promise.all(to(true).map(act)).then(() => {}), undefined, [chatId]);
}

export async function sleep(chatId: string, until: number | null): Promise<void> {
  const chat = chatOf(chatId);
  if (!chat || !(await tried({ type: 'sleep', chatId, until }))) return;
  const text = until === null ? t('list.did.wake', { title: chat.title }) : t('list.did.sleep', { title: chat.title, time: clockOf(until, Date.now()) });
  tell(() => text, () => act({ type: 'sleep', chatId, until: chat.sleepsUntil }));
}

export const stop = (chatId: string): Promise<boolean> => tried({ type: 'stop', chatId });
export const see = (chatId: string): Promise<boolean> => tried({ type: 'seen', chatId });
/** It stays so while it stands on the screen. */
export function unsee(chatId: string): Promise<boolean> {
  leaveUnseen(chatId);
  return tried({ type: 'unseen', chatId });
}

/** The same with several: one that refuses does not keep the others, and is told of with its reason. Gives back those with which it was done. */
export async function withAll(chatIds: string[], actionOf: (chatId: string) => Action): Promise<string[]> {
  for (const id of chatIds) own.add(id);
  const ends = await Promise.allSettled(chatIds.map((id) => act(actionOf(id))));
  const refused = ends.flatMap((end, index) => (end.status === 'rejected' ? [{ id: chatIds[index]!, why: end.reason as unknown }] : []));
  if (refused[0]) {
    const { id, why } = refused[0];
    const title = chatOf(id)?.title ?? '';
    tell(() => t('marked.refused', { count: refused.length, title, reason: failed(why) }));
  }
  return chatIds.filter((id) => !refused.some((one) => one.id === id));
}
/** The core deletes only what was put away, so one that was not is put away first; refused, it comes back. */
export async function deleteForGood(chatId: string): Promise<boolean> {
  const wasOpen = chatOf(chatId)?.archivedAt === null;
  if (wasOpen && !(await tried({ type: 'archive', chatId, archived: true }))) return false;
  const isGone = await tried({ type: 'delete', chatId });
  if (isGone) dropOf([chatId]);
  else if (wasOpen) await act({ type: 'archive', chatId, archived: false }).catch(() => {});
  return isGone;
}

/** The id of the new chat, null when it was refused. */
export async function branch(chatId: string, ownFolder?: true): Promise<string | null> {
  const newChatId = idBeside(chatId, newId());
  return (await tried({ type: 'branch', chatId, itemId: null, newChatId, ...(ownFolder && { ownFolder }) })) ? newChatId : null;
}
