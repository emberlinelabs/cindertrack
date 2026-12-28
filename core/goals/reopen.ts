import type { Action } from '../../protocol/wire.ts';
import { folderIsNew } from '../chats/new-folder.ts';
import { refuse } from '../chats/refuse.ts';
import { lookedAtAnew } from '../chats/start.ts';
import { commitOf, contains } from '../git/look.ts';
import { leftFolder } from '../store/chats.ts';
import type { Store } from '../store/open.ts';
import type { Goals } from './goals.ts';
import type { Landed } from './land.ts';
import type { LandingPorts } from './landings.ts';
import { Refused } from './states.ts';
import { topOf } from './tree.ts';

type Again = NonNullable<Extract<Action, { type: 'send' }>['again']>;
/** The setting of a goal: the message that began its round, so that one that comes twice begins none more. */
const begunBy = 'begun-by';

/** Whether this message has begun its round already: then only the message itself may still be missing. */
export const hasBegun = (store: Store, messageId: string, { goalId, round }: Again): boolean =>
  store.settings.get(goalId, begunBy) === messageId && store.goals.get(goalId)?.round === round + 1;

/**
 * Begins the next round of a goal that is done: where its chat works now, or in a new worktree where its own went with the landing. Never in the
 * person's checkout because of that.
 */
export async function reopen({ store, goals, makeFolder }: { store: Store; goals: Goals; makeFolder: LandingPorts['makeFolder'] }, chatId: string, messageId: string, { goalId, round }: Again): Promise<void> {
  const insist = () => {
    const goal = store.goals.get(goalId);
    const landed = store.settings.get(goalId, 'landed') as Landed | null;
    // One that was taken back has its own way, which lays the old change in.
    if (goal?.state !== 'done' || goal.leadChatId !== chatId || goal.round !== round || landed?.back) throw new Refused('goal-state', 'The goal has moved on meanwhile, so this cannot be done any more.');
    const other = store.goals.openOf([chatId]).find(({ leadChatId }) => leadChatId === chatId);
    if (other) refuse('cannot', `The goal "${other.title}" of this chat is not over. Land it or drop it first.`);
    return { goal, landed };
  };
  const { goal, landed } = insist();
  goals.mayGoOn(chatId);
  const chat = store.chats.get(chatId)!;
  const isGone = goal.branch !== null && chat.branch === null;
  const into = landed?.into ?? goal.cutFrom;
  const place = isGone ? { ...(await makeFolder(goal.projectId, goal.title, await tipOf(store, goal.projectId, into, landed))), cutFrom: into } : { folder: chat.folder, branch: chat.branch, cutFrom: chat.cutFrom ?? null };
  const begin = await goals.again(goalId, place, null);
  store.inOne(() => {
    insist();
    begin(chatId);
    store.settings.set(goalId, begunBy, messageId);
    const { start, runOver } = store.chats.get(chatId)!;
    store.chats.change(chatId, { archivedAt: null, start: lookedAtAnew(start), runStale: !runOver });
    if (!isGone) return;
    // A session belongs to the folder it was begun in.
    store.chats.change(chatId, { ...place, agentSession: null, resumeFrom: null, warmUntil: null, nativeGoal: null });
    store.settings.set(chatId, leftFolder, true);
    folderIsNew(store, chatId);
  });
}

/** What the branch it landed in is at, here or on the server, whichever has it. */
async function tipOf(store: Store, projectId: string, into: string | null, landed: Landed | null): Promise<string> {
  const project = store.projects.list().find(({ id }) => id === projectId)!;
  const top = (await topOf(project.path)) ?? project.path;
  for (const name of [into && `refs/heads/${into}`, landed?.server && `refs/remotes/${landed.server}`]) {
    const tip = name && (await commitOf(top, name));
    if (tip && (!landed || (await contains(top, tip, landed.commit)))) return tip;
  }
  return landed?.commit ?? 'HEAD';
}
