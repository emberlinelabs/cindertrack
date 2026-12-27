import { existsSync, lstatSync } from 'node:fs';
import path from 'node:path';

import type { Compared } from '../git/changes.ts';
import { spotOf } from '../git/look.ts';
import { bringBack } from '../git/discard.ts';
import type { Agreed, Done, Known, Plan } from '../git/steps.ts';
import { Stop } from '../git/stuck.ts';
import { beforeTurn, forget, keep, layOut, turnOver, undo, whatComesBack, whatUndoDoes } from '../git/undo.ts';
import { nameIn } from '../git/whose.ts';
import type { Store } from '../store/open.ts';
import { refuse } from './refuse.ts';
import { beforeOf } from './way-again.ts';

export type TurnFiles = ReturnType<typeof turnFilesOn>;

const notKept = 'The files from before this message were not kept.';

async function withFolder<T>(folder: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Stop && error.stuck.kind === 'gone') refuse('cannot', `The folder of this chat is not there any more: ${folder}`);
    throw error;
  }
}

function doneBy(done: Done, agreed: Agreed): { files: string[]; step: string | null } {
  if (done.state === 'done') return done;
  const { plan } = done;
  if (plan.state === 'nothing' || (plan.state === 'list' && plan.token === agreed.token)) return { files: [], step: null };
  if (plan.state === 'list') refuse('files-changed', 'Files have changed since you looked. Look again.');
  refuse('cannot', plan.state === 'none' ? notKept : `These files cannot be put back safely: ${plan.files.join(', ')}`);
}

/** An agent tells of a command a little after it began, and of its end a little after that. */
const late = 2000;
/** Whether this file changed last while one of these ran: by the time the system notes itself, which no `cp -p` and no unpacking sets back. Of one that is gone its folder says it. */
function wasTouched(top: string, file: string, ran: { from: number; to: number }[]): boolean {
  let place = path.join(top, file);
  let its = lstatSync(place, { throwIfNoEntry: false });
  while (!its && place !== top) its = lstatSync((place = path.dirname(place)), { throwIfNoEntry: false });
  return its !== undefined && ran.some(({ from, to }) => its.ctimeMs >= from - late && its.ctimeMs <= to + late);
}

/** The files of a chat's folder before and after its turns. A turn goes by the id of the message that began it. */
export function turnFilesOn({ store, now }: { store: Store; now(): number }) {
  function placeOf(chatId: string, messageId: string): { folder: string; at: number } {
    const chat = store.chats.get(chatId) ?? refuse('no-chat', 'There is no such chat.');
    const [row] = store.rowsOf(chatId, [messageId]);
    return { folder: chat.folder, at: row?.at ?? refuse('no-row', 'This message is not in the chat.') };
  }

  /** What agents were seen to change since then: in this chat, and in others that work in the same checkout. */
  async function knownSince(chatId: string, folder: string, at: number): Promise<Record<keyof Known, Set<string>>> {
    const top = (await spotOf(folder))?.top;
    const own = new Set<string>();
    const others = new Set<string>();
    if (top === undefined) return { own, others };
    for (const seen of store.changesSince(at)) {
      const name = nameIn(top, path.resolve(seen.folder, seen.path));
      if (name !== null) (seen.chatId === chatId ? own : others).add(name);
    }
    return { own, others };
  }

  /** What the turn changed without saying so, as a command does, is the chat's when nobody else worked there meanwhile. The person's own hands are not seen. */
  async function noteMade(folder: string, chatId: string, messageId: string, files: Compared[]): Promise<void> {
    const [message] = store.rowsOf(chatId, [messageId]);
    const top = (await spotOf(folder))?.top;
    if (!message?.turnId || top === undefined || files.length === 0) return;
    const { own, others } = await knownSince(chatId, folder, message.at);
    const namesOf = ({ path: file, from }: Compared) => (from === null ? [file] : [file, from]);
    const silent = files.filter((one) => !namesOf(one).some((file) => own.has(file)));
    const commands = store.commandsOf(chatId, message.turnId);
    let isAlone = true;
    for (const other of store.othersAtWork(chatId, message.at)) if ((await spotOf(other).catch(() => null))?.top === top) isAlone = false;
    const byCommand = new Set(isAlone ? silent.filter((one) => namesOf(one).every((file) => wasTouched(top, file, commands))) : []);
    // Without a command it was somebody else, and that is said nowhere: the turn has nothing to do with it.
    const open = commands.length === 0 ? 0 : silent.filter((one) => !byCommand.has(one) && !namesOf(one).some((file) => others.has(file))).length;
    if (!isAlone) return open > 0 ? store.counted(chatId, message.turnId, { others: open }) : undefined;
    store.counted(chatId, message.turnId, {
      counts: files.map((one) => ({ path: path.join(top, one.path), added: one.added, removed: one.removed, ...(byCommand.has(one) && { how: one.how }) })), ...(open > 0 && { others: open }),
    });
    store.made(chatId, message.turnId, files.flatMap(namesOf).filter((file) => !own.has(file)).map((file) => path.join(top, file)), now());
  }

  /** Files are not moved under the feet of another agent. */
  async function refuseIfOthersWork(chatId: string, folder: string): Promise<void> {
    const top = (await spotOf(folder))?.top;
    for (const chat of store.chats.lines()) {
      const isAtWork = chat.state === 'working' || chat.state === 'asking' || chat.background.length > 0;
      if (chat.id === chatId || !isAtWork) continue;
      const its = await spotOf(chat.folder).catch(() => null);
      if (its && its.top === top) refuse('busy', `"${chat.title}" is at work in the same folder. Stop it first, or wait for its end.`);
    }
  }

  return {
    /** Before a turn begins. Asked again for one message, the first time counts: the turn may be running by then. */
    async keep(folder: string, chatId: string, messageId: string): Promise<void> {
      // Then the agent says so itself.
      if (!existsSync(folder)) return;
      const kept = await keep(folder, chatId, messageId, { now });
      if (!kept.kept && kept.why === 'failed') console.error(`The files before message ${messageId} of chat ${chatId} could not be kept: ${kept.said}`);
    },
    /** Right after a turn ended, and only then: whatever is changed later would count as its work. Without it each file is asked about. */
    async over(folder: string, chatId: string, messageId: string): Promise<void> {
      await turnOver(folder, chatId, messageId, { now, found: (files) => noteMade(folder, chatId, messageId, files) });
    },
    /** What going back to before this message would do to the files. */
    async plan(chatId: string, messageId: string): Promise<Plan> {
      const { folder, at } = placeOf(chatId, messageId);
      return withFolder(folder, async () => whatUndoDoes(folder, chatId, messageId, await knownSince(chatId, folder, at)));
    },
    /** Does what the person saw and said yes to. Gives back the files, and the step that has them as they were; none when there was nothing to do, or it was done already. */
    async undo(chatId: string, messageId: string, agreed: Agreed): Promise<{ files: string[]; step: string | null }> {
      const { folder, at } = placeOf(chatId, messageId);
      return withFolder(folder, async () => {
        if (!(await spotOf(folder))) refuse('cannot', notKept);
        await refuseIfOthersWork(chatId, folder);
        return doneBy(await undo(folder, chatId, messageId, agreed, await knownSince(chatId, folder, at), now), agreed);
      });
    },
    /** What undoing the last going back of this chat would do to the files. */
    async planAgain(chatId: string): Promise<Plan> {
      const { folder } = store.chats.get(chatId) ?? refuse('no-chat', 'There is no such chat.');
      const step = beforeOf(store, chatId)?.step;
      return withFolder(folder, async () => (step ? whatComesBack(folder, step) : { state: 'nothing', left: [] }));
    },
    /** Does that. */
    async again(chatId: string, step: string, agreed: Agreed): Promise<string[]> {
      const { folder } = store.chats.get(chatId)!;
      return withFolder(folder, async () => {
        if (!(await spotOf(folder))) refuse('cannot', notKept);
        await refuseIfOthersWork(chatId, folder);
        return doneBy(await bringBack(folder, step, agreed, now), agreed).files;
      });
    },
    /** Gives the new folder of a branch the files as they were before this message. Files that were not kept then: null, and nothing is changed. */
    async layOut(chatId: string, messageId: string, to: string): Promise<{ left: string[] } | null> {
      const { folder } = placeOf(chatId, messageId);
      const then = (await spotOf(folder)) && (await beforeTurn(folder, chatId, messageId));
      if (!then) return null;
      await layOut(to, then);
      return { left: then.left.map(({ path: file }) => file) };
    },
    forget,
  };
}
