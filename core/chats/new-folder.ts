import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';

import { newId } from '../../protocol/ids.ts';
import { branchOf } from '../goals/tree.ts';
import { minutesFor, runCheck, type Ran } from '../goals/check-run.ts';
import { freshest } from '../git/exchange.ts';
import { isWithin } from '../git/ignored.ts';
import { beforeGoing, untilEmpty } from '../git/worktree.ts';
import { Refusal } from '../refusal.ts';
import { stepsBroughtBy, type FolderStep } from '../shells/around.ts';
import type { Store } from '../store/open.ts';
import { type Say, wordsIn } from '../words/words.ts';
import type { sayOn } from './queue.ts';

export interface NewFolderPorts {
  store: Store;
  home: string;
  environment(of: { project: string }): NodeJS.ProcessEnv;
  /** What the person set for a project, or for all. */
  valueOf(projectId: string, name: FolderStep): string | null;
  /** The ids of what they agreed to of all a project's folder brings. */
  agreed(projectId: string): string[];
  language(): string;
  say: ReturnType<typeof sayOn>;
  now(): number;
}

/** The setting of a chat whose folder has yet to be made ready: the row that says so, and whether a core has begun with it. */
const due = 'new-folder';
interface Due { row: string; isBegun: boolean }
/** In the step that writes down the chat and its folder. */
export const folderIsNew = (store: Pick<Store, 'settings'>, chatId: string): void => store.settings.set(chatId, due, { row: `folder:${newId()}`, isBegun: false } satisfies Due);

/** How long a server may take to tell its newest code before a chat begins without. */
const patience = 5_000;
/** The commit a folder is cut at: the newest of a branch, or of the one the project is on, as the server has it or as it is here. `commit` null: what the project is at. */
export async function newestOf(project: string, branch: string | null): Promise<{ commit: string | null; isLate: boolean }> {
  const name = branch ?? (await branchOf(project));
  if (name === null) return { commit: null, isLate: false };
  try {
    const { commit, trouble } = await freshest(project, name, { wait: patience });
    return { commit, isLate: trouble !== null && trouble !== 'gone' };
  } catch {
    // A repository without a commit, or a branch that is gone: whoever cuts the folder says so.
    return { commit: null, isLate: false };
  }
}

/** A folder of its own that a chat gets is made ready by a command of the project before its agent begins, such as `npm ci`, and tidied by another before it is taken away. */
export function newFoldersOn({ store, home, environment, valueOf, agreed, language, say, now }: NewFolderPorts) {
  const ended = new AbortController();
  const running = new Map<string, AbortController>();

  /** The person's own, else what the repository brings. */
  function lineFor(projectId: string, folder: string, step: FolderStep): { line: string; isAgreed: boolean } | null {
    const own = valueOf(projectId, step);
    if (own) return { line: own, isAgreed: true };
    const brought = stepsBroughtBy(folder).find((one) => one.step === step);
    return brought ? { line: brought.runs, isAgreed: agreed(projectId).includes(brought.id) } : null;
  }
  const run = (command: string, projectId: string, folder: string, signal: AbortSignal): Promise<Ran> =>
    runCheck(command, { folder, environment: environment({ project: projectId }), limit: minutesFor(store.settings, projectId) * 60_000, signal });

  /** In the line of the chat, before its agent is started. Never throws for a command that fails. */
  async function ready(chatId: string): Promise<void> {
    const its = store.settings.get(chatId, due) as Due | null;
    if (!its || ended.signal.aborted) return;
    const { projectId, folder } = store.chats.get(chatId)!;
    const found = lineFor(projectId, folder, 'setup');
    const over = () => store.settings.set(chatId, due, null);
    if (!found) return over();
    const command = found.line;
    if (!found.isAgreed) {
      return store.inOne(() => {
        over();
        say(chatId, 'info', (words) => words('chat.setupNotAgreed', { command }), { itemId: its.row });
      });
    }
    store.inOne(() => {
      store.settings.set(chatId, due, { ...its, isBegun: true } satisfies Due);
      say(chatId, 'info', (words) => words('chat.setupRuns', { command }), { itemId: its.row });
      // Something is at work here, and can be stopped, though it is no turn of the agent yet.
      store.chats.change(chatId, { state: 'working', since: now(), doing: { kind: 'run', text: command.split('\n')[0]!.slice(0, 200) } });
    });
    const stop = new AbortController();
    running.set(chatId, stop);
    const signal = AbortSignal.any([ended.signal, stop.signal]);
    // A core that was killed may have left it running: two of them would undo each other.
    if (its.isBegun) await untilEmpty(folder, AbortSignal.any([signal, AbortSignal.timeout(60_000)]));
    const { exitCode, tail } = await run(command, projectId, folder, signal);
    running.delete(chatId);
    // The next core begins it anew.
    if (ended.signal.aborted) return;
    store.inOne(() => {
      over();
      store.chats.change(chatId, { state: 'resting', since: null, doing: null });
      const how = stop.signal.aborted ? 'setupStopped' : exitCode === 0 ? 'setupDone' : 'setupFailed';
      say(chatId, how === 'setupFailed' ? 'warning' : 'info', (words) => words(`chat.${how}`, { command }), { itemId: its.row, ...(tail.trim() && { more: () => tail.trim() }) });
    });
  }

  /** Before one of ours is taken away. Throws where that failed: then it stays. */
  async function leave(folder: string): Promise<void> {
    const chats = store.chats.lines().filter((chat) => isWithin(folder, chat.folder));
    // The one it was made for: helpers that work in the same folder came later.
    const chat = chats.find(({ parentChatId }) => parentChatId === null) ?? chats.at(-1);
    if (!chat || !existsSync(chat.folder)) return;
    const its = lineFor(chat.projectId, chat.folder, 'cleanup');
    if (!its?.isAgreed) return;
    const { exitCode, tail } = await run(its.line, chat.projectId, chat.folder, ended.signal);
    if (exitCode === 0) return;
    const inWords = (words: Say) => words('chat.cleanupFailed', { command: its.line, folder });
    if (!ended.signal.aborted) say(chat.id, 'warning', inWords, tail.trim() ? { more: () => tail.trim() } : undefined);
    throw new Refusal(409, 'cleanup-failed', [inWords(wordsIn(language())), tail.trim()].filter(Boolean).join('\n'));
  }
  const forget = beforeGoing(path.join(realpathSync(home), 'worktrees'), leave);

  return {
    ready,
    /** The person does not want to wait for it any longer. */
    stop: (chatId: string): void => running.get(chatId)?.abort(),
    /** Ends what runs; what was not over is begun anew by the next core. */
    close(): void {
      ended.abort();
      forget();
    },
  };
}
