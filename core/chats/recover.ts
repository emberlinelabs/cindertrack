import fs from 'node:fs';
import path from 'node:path';

import type { AgentOptions } from '../../protocol/commands.ts';
import { readLog } from '../../runner/log.ts';
import type { Store } from '../store/open.ts';
import { findRunners, forgetRunner, openRunner } from './runner-door.ts';

const day = 24 * 60 * 60_000;

/** `taken-up`: the core holds it again, living or not. `left`: nobody knows it, but it is young or holds words. */
export interface Found {
  folder: string;
  what: 'taken-up' | 'removed' | 'left';
}

interface Parts {
  store: Store;
  runs: string;
  now(): number;
  open(chatId: string, folder: string, options: AgentOptions, isOfOtherBuild: boolean): void;
  /** The chat has a runner by the store, but there is no folder of it. */
  vanished(chatId: string, folder: string): void;
}

/** Looks at the start of a core at every folder of a runner, and at every chat that should have one. */
export async function recover({ store, runs, now, open, vanished }: Parts): Promise<Found[]> {
  const runners = (await findRunners(runs)).map(({ folder, input, isOfOtherBuild }) => ({ folder, input, isOfOtherBuild, chat: store.chats.get(input.chatId) }));
  const isKnown = ({ folder, chat }: (typeof runners)[number]) => chat?.runId === path.basename(folder);
  const found: Found[] = [];

  // Those the store knows first: a chat may have one of them only.
  for (const runner of [...runners.filter(isKnown), ...runners.filter((one) => !isKnown(one))]) {
    const { folder, input, isOfOtherBuild } = runner;
    const chat = store.chats.get(input.chatId);
    if (chat && isKnown(runner) && chat.runOver) {
      // The core ended between writing that down and removing the folder.
      forgetRunner(folder);
      found.push({ folder, what: 'removed' });
    } else if (chat && (isKnown(runner) || chat.runOver)) {
      // Known, or begun by a core that ended before it could write that down: then it was told nothing, and is as good as a new one.
      open(chat.id, folder, input.options, isOfOtherBuild);
      found.push({ folder, what: 'taken-up' });
    } else if (chat || store.deleted.has(input.chatId) || (isOld(folder) && isUnused(folder))) {
      await remove(folder);
      found.push({ folder, what: 'removed' });
    } else found.push({ folder, what: 'left' });
  }

  for (const chatId of store.chats.busy()) {
    const { runId, runOver } = store.chats.get(chatId)!;
    const folder = path.join(runs, runId ?? '');
    if (!runOver && !found.some((one) => one.folder === folder)) vanished(chatId, folder);
  }

  // What never became the folder of a runner.
  for (const name of fs.existsSync(runs) ? fs.readdirSync(runs) : []) {
    const folder = path.join(runs, name);
    if (runners.some((one) => one.folder === folder) || !isOld(folder) || !isUnused(folder)) continue;
    forgetRunner(folder);
    found.push({ folder, what: 'removed' });
  }
  return found;

  function isOld(folder: string): boolean {
    return now() - (fs.statSync(folder, { throwIfNoEntry: false })?.birthtimeMs ?? now()) > day;
  }
}

/** Nothing was ever given to its agent. Else what stands there may be nowhere else, as when an older database was put back: that stays. */
const isUnused = (folder: string): boolean => ![...readLog(folder, 0)].some((line) => 'doing' in line);

/** Nobody waits for this one: it is ended if it still lives. */
async function remove(folder: string): Promise<void> {
  await openRunner(folder, 0, { events() {}, gone() {} }).close();
  forgetRunner(folder);
}
