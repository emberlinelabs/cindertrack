import { existsSync } from 'node:fs';

import type { ChatHome, Landing } from '../../protocol/goals.ts';
import type { Action } from '../../protocol/wire.ts';
import { refuse } from '../chats/refuse.ts';
import { git, line } from '../git/run.ts';
import { plain } from '../plain.ts';
import type { Settings } from '../settings.ts';
import type { Store } from '../store/open.ts';
import { wordsIn } from '../words/words.ts';
import type { GoalNow } from './book.ts';
import type { Goals } from './goals.ts';
import { landingWords } from './landing-words.ts';
import type { Landings } from './landings.ts';
import { sightOf } from './sight.ts';
import { Refused } from './states.ts';

export interface HomePorts {
  store: Store;
  settings: Settings;
  goals: Pick<Goals, 'standsAs'>;
  landings: Pick<Landings, 'willDo' | 'press'>;
  language(): string;
  now(): number;
  isBusy(chatId: string): boolean;
}

/** So much of what the person asked for goes into the commit and the request. */
const mostWish = 500;

/**
 * What a chat made in a folder of its own, although its agent opened no goal: it becomes one as it stands, proven by nothing, and lands by the
 * road of all others. Its page says what was not checked, and what stops it is asked about there.
 */
export function homeOn({ store, settings, goals, landings, language, now, isBusy }: HomePorts) {
  /** With the id it would have. Null: this chat has no folder of its own, or a goal speaks for it. */
  async function asGoal(chatId: string, id: string, how: Landing['how']): Promise<GoalNow | null> {
    const chat = store.chats.get(chatId);
    if (!chat || chat.branch === null || chat.cutFrom === null || chat.parentChatId !== null || !existsSync(chat.folder)) return null;
    if (store.goals.list().some(({ id: itsId, leadChatId, folder, branch, state }) => (leadChatId === chatId || folder === chat.folder) && branch === chat.branch && state !== 'dropped' && !(state === 'done' && store.settings.get(itsId, 'asIs')))) return null;
    const base = await git(chat.folder, ['merge-base', 'HEAD', `refs/heads/${chat.cutFrom}`]).then(line, () => '');
    if (!base) return null;
    const first = store.firstWords(chatId);
    // Which model it was is for the list, not for a commit.
    const title = chat.compared ? chat.title.replace(/^[^:]*: /, '') : chat.title;
    return {
      id, projectId: chat.projectId, leadChatId: chatId, title, wish: first && first !== title ? plain(first, mostWish) : '', state: 'ready', round: 1, question: null,
      capShare: settings.of(chat.projectId).caps.goal, usedShare: null, land: { ...settings.of(chat.projectId).landing, how },
      folder: chat.folder, branch: chat.branch, base, cutFrom: chat.cutFrom, createdAt: chat.createdAt, changedAt: now(), endedAt: null,
    };
  }

  async function wayOf(chatId: string, how: Landing['how']): Promise<ChatHome['ways'][number] | null> {
    const goal = await asGoal(chatId, 'home', how);
    const sight = goal && (await sightOf(store, goal));
    if (!goal || !sight || sight.own.length === 0) return null;
    const lands = await landings.willDo(goal, sight);
    // Where there is no such branch, or no server to ask, it would only be a commit.
    if (!lands || !lands.key.startsWith(how === 'pull-request' ? 'land.pull-request' : 'land.merge') || (how === 'pull-request' && lands.values.server === undefined)) return null;
    return { how, lands };
  }

  return {
    /** What would bring it home, the merge first. */
    async of(chatId: string): Promise<ChatHome> {
      const chat = store.chats.get(chatId);
      if (!chat) return { ways: [] };
      const merge = settings.of(chat.projectId).landing.how === 'merge-push' ? 'merge-push' : 'merge';
      const ways = await Promise.all((['pull-request', merge] as const).toReversed().map((how) => wayOf(chatId, how)));
      return { ways: ways.filter((way) => way !== null) };
    },
    async bring({ goalId, chatId, how, seen, commits }: Extract<Action, { type: 'goal-home' }>): Promise<void> {
      // Pressed twice: it is under way.
      if (store.goals.get(goalId)) return;
      if (isBusy(chatId)) refuse('busy', 'The agent is at work. Stop it first, or wait for its end.');
      const way = await wayOf(chatId, how);
      const goal = await asGoal(chatId, goalId, how);
      if (!way || !goal || way.lands.seen !== seen) throw new Refused('goal-moved', landingWords(wordsIn(language())).notAsSeen);
      const sight = await sightOf(store, goal);
      store.inOne(() => {
        if (store.goals.get(goalId)) return;
        store.goals.add(goal);
        store.settings.set(goalId, 'files', sight.own.map(({ path, added, removed }) => ({ path, added, removed })));
        store.goalChats.add({ goalId, chatId, round: 1, role: 'maker' });
        goals.standsAs(goalId, sight);
      });
      await landings.press(goalId, { seen, commits });
    },
  };
}
