import { existsSync, realpathSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';

import { looseProject } from '../../protocol/ids.ts';
import { throwAway } from '../crew/folders.ts';
import { repositoryOf } from '../git/run.ts';
import { forget } from '../git/undo.ts';
import { removeWorktree } from '../git/worktree.ts';
import { stuckOf } from '../goals/land.ts';
import type { Chat } from '../store/chats.ts';
import type { Store } from '../store/open.ts';
import type { Chats } from './chats.ts';
import { refuse } from './refuse.ts';

interface DeletePorts {
  store: Store;
  chats: Pick<Chats, 'alone' | 'isBusy'>;
  home: string;
  /** The worktree this folder is in that goes with its chat; null: none does. */
  worktreeOf(folder: string): string | null;
  now(): number;
  /** Ends what runs for it, and tells whoever waits for it. */
  closeSurface(surfaceId: string): Promise<void>;
}

/** Deletes a chat for good, with those that were begun for it and the goals it led. The agent's own file of the conversation is not touched. */
export function deletingOn({ store, chats, home, worktreeOf, now, closeSurface }: DeletePorts) {
  const { deleted } = store;

  /** The chats that go, if they may. */
  function lookAt(chatId: string): Chat[] {
    const all = deleted.familyOf(chatId).map((id) => store.chats.get(id)!);
    if (all[0]!.archivedAt === null) refuse('not-archived', 'Only a chat that was put away can be deleted.');
    const goal = store.goals.list().find(({ leadChatId, endedAt }) => endedAt === null && all.some(({ id }) => id === leadChatId));
    if (goal) refuse('busy', `The goal "${goal.title}" of this chat is not over. Land it or drop it first.`);
    const run = store.scheduleRuns.open().find((one) => all.some(({ id }) => id === one.chatId));
    if (run) refuse('busy', `A run of the schedule "${store.schedules.get(run.scheduleId)!.name}" is not over in this chat. Stop it first.`);
    const isAtWork = ({ id, state, background }: Chat) => chats.isBusy(id) || state === 'asking' || background.length > 0 || (store.helpers.get(id)?.state ?? 'ended') !== 'ended';
    const atWork = all.find(isAtWork);
    if (atWork) refuse('busy', atWork.id === chatId ? 'The agent is at work. Stop it first.' : `"${atWork.title}", which belongs to this chat, is at work. Stop it first.`);
    return all;
  }

  /** Worktrees go only when all that is in them is somewhere else too, and never from under another chat. */
  async function clearWorktrees(all: Chat[]): Promise<void> {
    const ids = new Set(all.map(({ id }) => id));
    const stays = new Set(store.chats.lines().filter(({ id }) => !ids.has(id)).map(({ folder }) => worktreeOf(folder)));
    // Those of helpers first: what they made may have been brought into the one of their chat.
    const places = new Map(all.toReversed().map((chat) => [worktreeOf(chat.folder), chat]));
    for (const [place, { id, projectId, branch, cutFrom }] of places) {
      // What was cut off in the middle of its removal has this name.
      if (place === null || stays.has(place) || ![place, `${place}.going`].some((one) => existsSync(one))) continue;
      const helper = store.helpers.get(id);
      if (helper?.role && helper.made && place.endsWith(`-${helper.made.name}`)) {
        // Only a copy of what its chat has, to look at.
        await throwAway({ from: projectOf(projectId), home, name: helper.made.name });
        continue;
      }
      if (branch === null) refuse('has-work', `The folder ${place} is a copy without Git, so it cannot be told whether its work is anywhere else. Remove the folder, then delete the chat.`);
      const answer = await repositoryOf(projectOf(projectId))
        .then((repository) => removeWorktree(place, { branch, into: [...(cutFrom ? [`refs/heads/${cutFrom}`] : []), 'HEAD'], repository }))
        .catch((error) => {
          const stuck = stuckOf(error);
          return refuse('cannot', 'said' in stuck ? `The folder ${place} of this chat could not be removed: ${stuck.said}` : `The folder ${place} of this chat could not be removed.`);
        });
      if (answer.gone) continue;
      const { files, commits, repositories, running } = answer.loss;
      const why = [...files, ...commits.map(({ title }) => title), ...repositories, ...running.map(({ name }) => name)].slice(0, 5).join(', ');
      refuse('has-work', why ? `The folder ${place} holds work that would be lost: ${why}. Bring it to where it belongs or remove the folder, then delete the chat.` : `The folder ${place} holds work that would be lost. Bring it to where it belongs or remove the folder, then delete the chat.`);
    }
  }
  const projectOf = (projectId: string) => store.projects.list().find(({ id }) => id === projectId)!.path;

  /**
   * What is left of the files of deleted chats. Whatever cannot be removed now, or is still named by another chat such as one branched off it, is tried
   * again after the next one that is deleted, and by the next core.
   */
  async function clearFiles(): Promise<void> {
    const all = deleted.withFiles();
    const named = store.space.filesNamed(all.filter((id) => existsSync(path.join(home, 'files', id))));
    for (const id of all) {
      if (named.has(id)) continue;
      try {
        await rm(path.join(home, 'files', id), { recursive: true, force: true, maxRetries: 3 });
        deleted.filesGone(id);
      } catch (error) {
        console.error(`The files of ${id}, which was deleted, could not be removed:`, error);
      }
    }
  }

  /** The private folder of a chat without a project goes with the last chat that works in it. */
  async function clearLoose(all: Chat[]): Promise<void> {
    const stays = new Set(store.chats.lines().map(({ folder }) => folder));
    for (const { projectId, folder } of all) {
      // Older versions let a chat that was read in work in the folder that holds those of all the others.
      if (projectId !== looseProject || stays.has(folder) || path.dirname(folder) !== projectOf(looseProject)) continue;
      await rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch((error) => console.error(`The folder ${folder} of a chat that was deleted could not be removed:`, error));
    }
  }

  /** Holds all of them, so that no agent begins in one meanwhile. Those above come first everywhere: two that wait for each other cannot be. */
  function withAll(all: Chat[], work: (endRunners: () => Promise<void>) => Promise<void>): Promise<void> {
    const ends: (() => Promise<void>)[] = [];
    const next = ([chat, ...others]: Chat[]): Promise<void> => {
      if (!chat) return work(async () => { for (const end of ends) await end(); });
      return chats.alone(chat.id, (end) => (ends.push(end), next(others)));
    };
    return next(all);
  }

  return {
    clearFiles,
    async delete(chatId: string): Promise<void> {
      await withAll(lookAt(chatId), async (endRunners) => {
        if (deleted.has(chatId)) return;
        lookAt(chatId);
        await endRunners();
        const all = lookAt(chatId);
        await clearWorktrees(all);
        for (const { id, folder, projectId } of all) {
          // Its last days of undoing are no reason to keep the chat.
          await forget(existsSync(folder) ? folder : projectOf(projectId), id).catch((error) => console.error(`What was kept of the files of chat ${id} could not be let go:`, error));
        }
        const its = store.surfaces.idsOfChats(all.map(({ id }) => id));
        for (const { id, pinned, closedAt } of store.surfaces.lines(its)) if (!pinned && closedAt === null) await closeSurface(id);
        store.inOne(() => {
          const still = lookAt(chatId);
          if (still.some(({ id }) => !all.some((one) => one.id === id))) refuse('busy', 'Another chat was begun for this one just now. Try again.');
          deleted.delete(still.map(({ id }) => id), now());
        });
        await clearFiles();
        await clearLoose(all);
      });
    },
  };
}
