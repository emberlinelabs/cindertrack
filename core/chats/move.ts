import { statSync } from 'node:fs';

import { looseProject } from '../../protocol/ids.ts';
import type { Action } from '../../protocol/wire.ts';
import { furtherFolders } from '../store/chats.ts';
import type { Store } from '../store/open.ts';
import type { Chats } from './chats.ts';
import { refuse } from './refuse.ts';

export const furtherOf = (store: Pick<Store, 'settings'>, chatId: string): string[] => (store.settings.get(chatId, furtherFolders) ?? []) as string[];

/** The setting of a chat that was moved: the folders it worked in before, the last one last. */
export const movedFrom = 'moved-from';

/** For an agent that begins anew after a move. Null: this chat was never moved. */
export function whereItWas(store: Store, chatId: string, folder: string): string | null {
  const before = ((store.settings.get(chatId, movedFrom) ?? []) as string[]).filter((one) => one !== folder);
  return before.length === 0 ? null : `This conversation worked in ${before.join(', then in ')} before. Paths and files in what was said may mean that folder. From now on you work in ${folder}.`;
}

/**
 * Takes a chat into another project. A session belongs to the folder it was begun in, so the agent begins anew with what was said. Its files stay
 * where they are, and it may go on reading them there. What it did for goals, and the helpers it had, stay with the project they worked in.
 */
export function movingOn({ store, chats }: { store: Store; chats: Pick<Chats, 'alone' | 'isBusy' | 'say'> }) {
  return async function move({ chatId, projectId }: Extract<Action, { type: 'move' }>): Promise<void> {
    await chats.alone(chatId, async (endRunner) => {
      const chat = store.chats.get(chatId)!;
      if (chat.projectId === projectId) return;
      const project = store.shown.projects(store.projects.list()).find(({ id }) => id === projectId) ?? refuse('no-project', 'There is no such project.');
      if (!statSync(project.path, { throwIfNoEntry: false })?.isDirectory()) refuse('cannot', `There is no folder ${project.path}`);
      if (chats.isBusy(chatId) || chat.state === 'asking' || chat.background.length > 0) refuse('busy', 'The agent is at work. Stop it first, or wait for its end.');
      const goal = store.goals.list().find(({ leadChatId, endedAt }) => leadChatId === chatId && endedAt === null);
      if (goal) refuse('busy', `The goal "${goal.title}" of this chat is not over. Land it or drop it first.`);
      if (chat.branch !== null) refuse('has-work', 'This chat works in a folder of its own. Bring its work home or remove that folder first.');
      await endRunner();
      store.inOne(() => {
        const { folder } = store.chats.get(chatId)!;
        const before = (store.settings.get(chatId, movedFrom) ?? []) as string[];
        store.settings.set(chatId, movedFrom, [...before.filter((one) => one !== folder), folder]);
        // Another project has other tool servers, and there is no cache left to spare.
        store.chats.change(chatId, { projectId, folder: project.path, agentSession: null, resumeFrom: null, warmUntil: null, context: null, nativeGoal: null, start: null });
        // What it made in its private folder is nowhere else.
        const more = furtherOf(store, chatId);
        store.settings.set(chatId, furtherFolders, [...new Set([...more, ...(chat.projectId === looseProject ? [folder] : [])])].filter((one) => one !== project.path));
        chats.say(chatId, 'info', (say) => say('chat.moved', { project: project.name }));
      });
    });
  };
}
