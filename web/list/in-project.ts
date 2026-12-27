import { useEffect, useState } from 'react';
import type { Branch, Commit } from '../../protocol/git.ts';
import type { NameHit } from '../../protocol/files.ts';
import { isEnoughToFind } from '../../protocol/plain.ts';
import type { View } from '../changes/more.tsx';
import { keep } from '../frame/kept.ts';
import { openFile } from '../frame/open-file.ts';
import { go, usePlace } from '../frame/place.ts';
import { idOfNew, projectOfNew } from '../live/not-yet.ts';
import { isLoose } from '../live/loose.ts';
import { useChat } from '../live/use-store.ts';
import { askCore, wayTo } from '../panels/ask-core.ts';
import type { Found, Hit } from './finding.ts';
import { fit, wordsOf } from './match.ts';

/** So many of each: they stand under all that is found by its name in the app, and never push that away. */
const most = 5;
/** As long as the search in the chats waits: both are asked once a word. */
const pause = 120;
const none: Found[] = [];

/** What is looked through beside the app itself: the project of the open chat, or of the new one. */
function useWhere(): { projectId: string; chatId: string } | null {
  const place = usePlace();
  const chatId = 'chatId' in place ? place.chatId : '';
  const projectId = useChat(chatId)?.projectId ?? projectOfNew(chatId) ?? (place.view === 'new' ? place.projectId : undefined);
  return projectId === undefined || projectId === '' || isLoose(projectId) ? null : { projectId, chatId: chatId || idOfNew(projectId) };
}

const show = (chatId: string, view: View) => () => {
  keep(`changes view ${chatId}`, view);
  go({ view: 'changes', chatId });
};

/** Files by name, commits by words, who made them and their id, and branches by name. Each stands as soon as it is there; one that cannot be read is left out. */
export function useInProject(query: string): Found[] {
  const where = useWhere();
  const [projectId, chatId] = [where?.projectId, where?.chatId];
  const [found, setFound] = useState<{ files?: Hit[]; commits?: Hit[]; branches?: Hit[] }>({});
  const words = query.trim();
  const isAsked = projectId !== undefined && isEnoughToFind(wordsOf(words).join(''));
  useEffect(() => {
    if (!isAsked) return setFound({});
    const of = { projectId: projectId!, chatId: chatId! };
    const over = new AbortController();
    const ask = <T,>(what: string, asked: Record<string, string>, hitsOf: (answer: T) => Hit[], name: 'files' | 'commits' | 'branches') => {
      const put = (hits: Hit[]) => { if (!over.signal.aborted) setFound((now) => ({ ...now, [name]: hits })); };
      askCore<T>(wayTo(of, what, asked), { signal: over.signal }).then((answer) => put(hitsOf(answer)), () => put([]));
    };
    const timer = setTimeout(() => {
      ask<{ hits: NameHit[] }>('files/names', { find: words }, ({ hits }) => hits.filter(({ kind }) => kind !== 'folder').slice(0, most).map(({ path, marks }) => {
        const from = path.lastIndexOf('/') + 1;
        return {
          key: `file ${path}`, name: path.slice(from), marks: marks.flatMap(([a, b]): Hit['marks'] => (b > from ? [[Math.max(a, from) - from, b - from]] : [])),
          under: { text: path.slice(0, Math.max(0, from - 1)), marks: [] }, to: () => void openFile({ view: 'files', chatId: of.chatId, path }), worth: 1, at: 0,
        };
      }), 'files');
      ask<{ commits: Commit[] }>('git/commits', { words }, ({ commits }) => commits.slice(0, most).map((commit) => ({
        key: `commit ${commit.id}`, name: commit.subject, marks: fit(words, commit.subject).marks, under: { text: `${commit.id.slice(0, 8)} · ${commit.author}`, marks: [] },
        to: show(of.chatId, { is: 'history', commit }), worth: 1, at: commit.at,
      })), 'commits');
      ask<{ branches: Branch[] }>('git/branches', { search: words }, ({ branches }) => branches.slice(0, most).map(({ ref, name, remote, subject, at }) => ({
        key: `branch ${ref}`, name: remote ? `${remote}/${name}` : name, marks: fit(words, remote ? `${remote}/${name}` : name).marks, under: { text: subject, marks: [] }, to: show(of.chatId, { is: 'history', of: ref }), worth: 1, at,
      })), 'branches');
    }, pause);
    return () => {
      over.abort();
      clearTimeout(timer);
    };
  }, [isAsked, words, projectId, chatId]);
  if (!isAsked) return none;
  return (['files', 'commits', 'branches'] as const).map((name) => ({ name, hits: found[name] ?? [] })).filter(({ hits }) => hits.length > 0);
}
