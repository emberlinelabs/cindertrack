import { use, useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import type { GoalLine } from '../../protocol/goals.ts';
import type { SurfaceLine } from '../../protocol/surfaces.ts';
import type { ChatLine, ListPart } from '../../protocol/wire.ts';
import type { LineState } from './connection.ts';
import { here } from './here.ts';
import { projectOfNew } from './not-yet.ts';
import { Beside, useOnScreen } from './on-screen.ts';
import type { SurfaceNow } from './surfaces.ts';
import type { ChatView, Lists, PartState, Store } from './store.ts';
import type { Waiting } from './waiting.ts';

/** Draws again only when `read` gives another object: the store never makes a new one for what did not change. */
function useStore<T>(read: (store: Store) => T): T {
  const { store } = here();
  return useSyncExternalStore(store.subscribe, () => read(store));
}

export const useLineState = (): LineState => useStore((store) => store.line());
/** Every line told so far, which is not all there are. A component that shows one of them takes `useChat` or `useGoal`. */
export const useLists = (): Lists => useStore((store) => store.lists());
/** One that is older than what was told is asked for. */
export function useChat(id: string): ChatLine | undefined {
  const chat = useStore((store) => store.chat(id));
  useNeed('chats', id, chat);
  return chat;
}
/** Where the tools of a chat are at work; before it is there, in the folder of its project. */
export function useWorkplace(chatId: string): Pick<ChatLine, 'projectId' | 'folder'> | undefined {
  const project = useLists().projects.find(({ id }) => id === projectOfNew(chatId));
  const chat = useStore((store) => store.chat(chatId));
  useNeed('chats', chatId, chat);
  return chat ?? (project && { projectId: project.id, folder: project.path });
}
export function useGoal(id: string): GoalLine | undefined {
  const goal = useStore((store) => store.goal(id));
  useNeed('goals', id, goal);
  return goal;
}
export function useSurfaceLine(id: string): SurfaceLine | undefined {
  const surface = useStore((store) => store.surface(id));
  useNeed('surfaces', id, surface);
  return surface;
}
/** The screens of a chat, and by which act those are written that are written for the first time: as text, so that it is the same as long as nothing of that changes. */
export const useSurfacesMade = (chatId: string): string => useStore((store) => {
  const mine = store.lists().surfaces.filter((line) => line.chatId === chatId);
  return JSON.stringify([mine.map(({ id }) => id), mine.flatMap(({ id, beingMadeIn }) => (beingMadeIn ? [[beingMadeIn, id]] : []))]);
});
function useNeed(kind: 'chats' | 'goals' | 'surfaces', id: string, line: object | undefined): void {
  const { store } = here();
  const isMissing = id !== '' && !line && projectOfNew(id) === null;
  // After a new beginning of the lists it may be missing again.
  const { is } = useLineState();
  useEffect(() => { if (isMissing && is === 'on') store.need(kind, id); }, [store, kind, id, isMissing, is]);
}
/** The core has said that there is no such thing, or has told all there is. */
export const useIsAbsent = (id: string): boolean => useStore((store) => store.isAbsent(id));

/** Older ones of a list. `isLookedAt`: they are asked for by themselves, for as long as that is so. */
export function useOlder({ of, projectId }: ListPart, isLookedAt: boolean): { state: PartState; ask: () => void } {
  const { store } = here();
  const state = useStore(() => store.partOf({ of, projectId }));
  const { is } = useLineState();
  const ask = useCallback(() => store.older({ of, projectId }), [store, of, projectId]);
  useEffect(() => { if (isLookedAt && state === 'more' && is === 'on') ask(); }, [isLookedAt, state, is, ask]);
  return { state, ask };
}
export const useWaiting = (chatId: string): Waiting[] => useStore((store) => store.waiting(chatId));

/** Watches the chat as long as the component stands and can be seen. Not `isShown`: only a part of it is read, and what is new in it stays unseen. */
export function useChatRows(chatId: string, isShown = true): ChatView & { loadOlder(most?: number): void } {
  const { store } = here();
  const isOnScreen = useOnScreen();
  useWatch(chatId, isShown);
  // Out of sight it stays as it was left, also when the store lets go of its rows.
  const last = useRef<ChatView | null>(null);
  const view = useStore(() => (isOnScreen ? null : last.current) ?? store.view(chatId));
  last.current = view;
  const loadOlder = useCallback((most?: number) => void store.loadOlder(chatId, most), [store, chatId]);
  return { ...view, loadOlder };
}
/** `isShown`: the person is at this chat, unless it stands in the panel of another one. */
export function useWatch(chatId: string, isShown: boolean): void {
  const { store } = here();
  const [isOnScreen, isBeside] = [useOnScreen(), use(Beside)];
  useEffect(() => (isOnScreen ? store.watch(chatId, isShown && !isBeside) : undefined), [store, chatId, isShown, isBeside, isOnScreen]);
}

/** What came to this chat while the page was away is not here yet: its end may be another one. */
export const useIsBehind = (chatId: string): boolean => useStore((store) => store.isBehind(chatId));

/** Watches the surface as long as the component stands; null until the core has told of it. */
export function useSurface(id: string): SurfaceNow | null {
  const { surfaces } = here().store;
  useEffect(() => surfaces.watch(id), [surfaces, id]);
  return useSyncExternalStore(surfaces.subscribe, () => surfaces.now(id));
}
