import type { Lodgers } from '../../protocol/git.ts';
import { isWithin } from '../git/ignored.ts';
import type { Store } from '../store/open.ts';
import { portOf } from '../trees.ts';

const chatsIn = (store: Store, folder: string) => store.chats.lines().filter((chat) => isWithin(folder, chat.folder));

/** The chats that work in a folder or below it, and the goals there that are not over. */
export const lodgersOf = (store: Store) => (folder: string): Lodgers => ({
  chats: chatsIn(store, folder).map(({ id, title, archivedAt, helper }) => ({ id, title, isAway: archivedAt !== null, isEndedHelper: helper?.state === 'ended' && helper.role === null })),
  goals: store.goals.list().filter((goal) => goal.endedAt === null && isWithin(folder, goal.folder)).map(({ title }) => title),
  port: portOf(store.settings, folder),
});

/** The folder is gone. Chats that were put away go on in the folder of the project, if somebody takes them out again. */
export const moveOut = (store: Store) => (folder: string): void => {
  for (const { id, projectId } of chatsIn(store, folder)) {
    const { path } = store.projects.list().find((one) => one.id === projectId)!;
    store.chats.change(id, { folder: path, branch: null, cutFrom: null, agentSession: null, resumeFrom: null, warmUntil: null, nativeGoal: null });
  }
};
