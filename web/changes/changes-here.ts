import { useCallback, useEffect, useRef, useState } from 'react';
import type { FolderChanges } from '../../protocol/git.ts';
import { useLook, type FilesOf } from '../live/looks.ts';
import { useOnScreen } from '../live/on-screen.ts';
import { useChat, useLists } from '../live/use-store.ts';
import { askCore, wayTo } from '../panels/ask-core.ts';

export interface Wanted {
  /** A branch by its full name, or a commit; nothing: the last commit. */
  base?: string;
  hideSpace?: boolean;
  /** Says of each file whether its differences hold this. */
  text?: string;
  /** What this chat did since it began, committed or not. */
  chat?: string;
}

/** The last answers, so that a page that comes back has something to show at once. */
const known = new Map<string, FolderChanges>();
const mostKnown = 20;

/** The way to ask Git about the folder this chat works in: a worktree is named, the project's own folder is not. */
export function useGitWay({ projectId, chatId }: Required<FilesOf>): (what: string, query?: Record<string, string | number | undefined>) => string {
  const folder = useChat(chatId)?.folder;
  const project = useLists().projects.find(({ id }) => id === projectId)?.path;
  const own = folder === project ? undefined : folder;
  return useCallback((what, query = {}) => wayTo({ projectId }, `git/${what}`, { ...query, folder: own }), [projectId, own]);
}

/** What is different in the folder a chat works in. Read again when the core says so, when a turn is over and when the person comes back. */
export function useFolderChanges(of: Required<FilesOf>, { base, hideSpace = false, text, chat }: Wanted = {}): { changes: FolderChanges | null; error: Error | null; again: () => Promise<void> } {
  const wayOf = useGitWay(of);
  const way = wayOf('changes', { base, hideSpace: hideSpace ? 1 : undefined, text: text || undefined, chat });
  const isAtWork = useChat(of.chatId)?.state === 'working';
  const [, draw] = useState({});
  const error = useRef<{ way: string; error: Error } | null>(null);
  const turn = useRef(0);
  /** While one searches, the answer before stays until the next one is there. */
  const last = useRef<{ of: string; answer: FolderChanges } | null>(null);
  const without = wayOf('changes', { base, hideSpace: hideSpace ? 1 : undefined, chat });

  const again = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const answer = await askCore<FolderChanges>(way);
      // An older answer never takes the place of a newer one.
      if (turn.current !== mine) return;
      error.current = null;
      // The same as before: nothing is drawn anew.
      if (JSON.stringify(known.get(way)) === JSON.stringify(answer)) return;
      known.delete(way);
      known.set(way, answer);
      if (known.size > mostKnown) known.delete(known.keys().next().value!);
    } catch (thrown) {
      if (turn.current !== mine) return;
      error.current = { way, error: thrown as Error };
    }
    draw({});
  }, [way]);

  useLook(of, ['.git'], again);
  const isOnScreen = useOnScreen();
  useEffect(() => {
    // Whoever comes back to it looks anew (`useLook`).
    if (isOnScreen) void again();
  }, [again, isAtWork]);
  useEffect(() => {
    if (!isOnScreen) return;
    // On an installed iPhone app only this tells that somebody is back.
    const back = () => void (document.visibilityState === 'visible' && again());
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [again, isOnScreen]);
  const now = known.get(way);
  if (now) last.current = { of: without, answer: now };
  return { changes: now ?? (last.current?.of === without ? last.current.answer : null), error: error.current?.way === way ? error.current.error : null, again };
}
