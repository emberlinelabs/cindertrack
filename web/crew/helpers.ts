import { useSyncExternalStore } from 'react';
import { z } from 'zod';
import type { ChatLine } from '../../protocol/wire.ts';
import { ask } from '../live/ask.ts';
import { here } from '../live/here.ts';
import type { Lists } from '../live/store.ts';
import { useAsked } from '../live/use-asked.ts';
import { useLists } from '../live/use-store.ts';
import { askersByGoal, isUnderWay } from './state.ts';

/** What a helper's own folder holds, each part only where Git can tell it. */
const LeftSchema = z.object({ commits: z.number().nullable(), open: z.array(z.string()).nullable(), summary: z.string().nullable() });
export type Left = z.infer<typeof LeftSchema>;
const HelperSchema = z.object({
  id: z.string(),
  task: z.string(),
  ownFolder: z.boolean(),
  /** A check that the person asked for with a button of the goal. */
  byPerson: z.boolean(),
  last: z.object({ how: z.enum(['done', 'failed', 'stopped', 'lost']), took: z.number(), trouble: z.string().nullable(), words: z.string() }).nullable(),
  /** Null: it has no folder of its own, or no longer. */
  left: LeftSchema.nullable(),
});
export type HelperPage = z.infer<typeof HelperSchema>;
/** `GET /api/chats/:id/helpers`. */
const HelpersSchema = z.object({ helpers: z.array(HelperSchema) });

const LossSchema = z.object({
  files: z.array(z.string()),
  commits: z.array(z.object({ id: z.string(), title: z.string() })),
  repositories: z.array(z.string()),
  running: z.array(z.object({ pid: z.number(), name: z.string() })),
  busy: z.string().nullable(),
  locked: z.boolean(),
  token: z.string(),
});
export type Loss = z.infer<typeof LossSchema>;
const RemovedSchema = z.object({ gone: z.boolean(), loss: LossSchema.optional() });

const none: ChatLine[] = [];
export const helpersOf = (chats: ChatLine[], parentId: string): ChatLine[] => (parentId ? chats.filter((chat) => chat.parentChatId === parentId) : none);

/** Another text when a helper of this chat or goal begins or ends: only then is there something new to read. */
function stampOf(lists: Lists, ofId: string): string {
  const known = stamps.get(lists) ?? new Map<string, string>();
  stamps.set(lists, known);
  if (!known.has(ofId)) known.set(ofId, lists.chats.filter(({ parentChatId, helper }) => parentChatId === ofId || helper?.goalId === ofId).map(({ id, helper }) => `${id}${helper?.state}${helper?.endedAt}`).join(' '));
  return known.get(ofId)!;
}
const stamps = new WeakMap<Lists, Map<string, string>>();
export function useStamp(ofId: string): string {
  const { store } = here();
  return useSyncExternalStore(store.subscribe, () => stampOf(store.lists(), ofId));
}

/** No line tells when a folder is removed, so whoever shows what is in them is told here. */
const folders = { removed: 0, listeners: new Set<() => void>() };
const onRemoved = (listener: () => void) => {
  folders.listeners.add(listener);
  return () => void folders.listeners.delete(listener);
};

/** What is known of the helpers of a chat beyond their lines. Whoever shows it is not drawn again for what the helpers do meanwhile. */
export function useHelpers(parentId: string): HelperPage[] | null {
  const removed = useSyncExternalStore(onRemoved, () => folders.removed);
  return useAsked(HelpersSchema, `/api/chats/${encodeURIComponent(parentId)}/helpers`, `${useStamp(parentId)} ${removed}`).value?.helpers ?? null;
}
export const useHelper = (parentId: string, helperId: string): HelperPage | null => useHelpers(parentId)?.find(({ id }) => id === helperId) ?? null;

/** The helper of this goal that waits for the person. */
export const useAsker = (goalId: string): ChatLine | undefined => askersByGoal(useLists().chats).get(goalId);

export const stopHelpers = (parentId: string): Promise<unknown> => ask(z.object({}), `/api/chats/${encodeURIComponent(parentId)}/helpers/stop`, { method: 'POST' });

export const goOn = (helperId: string): Promise<unknown> => ask(z.object({}), `/api/helpers/${encodeURIComponent(helperId)}/go-on`, { method: 'POST' });

/** Null: it is gone. Else it is still there, and this is what would go with it: `agreed` is the token of just this loss. */
export async function removeFolder(helperId: string, agreed?: string): Promise<Loss | null> {
  const { loss } = await ask(RemovedSchema, `/api/helpers/${encodeURIComponent(helperId)}/remove-folder`, { method: 'POST', body: agreed === undefined ? {} : { agreed } });
  if (loss) return loss;
  folders.removed++;
  for (const listener of folders.listeners) listener();
  return null;
}

/** It had a folder of its own, by what its line says; whether that is still there only the core knows. */
export const hadOwnFolder = (chat: ChatLine, parent: ChatLine | undefined): boolean =>
  chat.helper !== undefined && chat.helper.role === null && !isUnderWay(chat) && parent !== undefined && chat.folder !== parent.folder;
