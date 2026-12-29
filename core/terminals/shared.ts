import { z } from 'zod';

import type { Abilities } from '../../adapters/contract.ts';
import type { ToolAnswer } from '../../protocol/commands.ts';
import type { ShellLine } from '../../protocol/shells.ts';
import type { BesideChats } from '../chats/act.ts';
import type { ChatsPorts } from '../chats/chats.ts';
import type { sayOn } from '../chats/queue.ts';
import { refuse } from '../chats/refuse.ts';
import type { Shells } from '../shells/shells.ts';
import { inTerminal, type Chat } from '../store/chats.ts';
import type { Store } from '../store/open.ts';

const RunSchema = z.object({ program: z.string(), words: z.array(z.string()), environment: z.record(z.string(), z.string()) });
const KeysSchema = z.object({ keys: z.string() });
const HoldSchema = z.object({ how: z.enum(['back', 'aside', 'go']) });

const done: ToolAnswer = { ok: true, text: '' };

/**
 * Chats whose agent's own program runs in a terminal beside them, on the same conversation. The runner holds the agent as ever; it asks for the terminal
 * over its line to the core (`runner/beside.ts`), and the shell knows its chat. That the person wants it is a setting of the chat: from that alone
 * `chats.ts` sees which runner has to go and which has to come.
 */
export function sharedOn({ store, abilitiesOf, labelOf, mayOpen, isByKey, say }: {
  store: Store;
  abilitiesOf(adapter: string): Promise<Abilities>;
  labelOf(adapter: string): Promise<string>;
  /** False for whoever was let in without a terminal. */
  mayOpen: boolean;
  isByKey(chatId: string): boolean;
  say: ReturnType<typeof sayOn>;
}) {
  let shells: Shells | null = null;
  /** Programs that their runner ends: whoever ends one in the terminal closes it, and a runner may only be making room for the next. */
  const ending = new Set<string>();

  const own = () => shells ?? refuse('cannot', 'There are no terminals here.');
  const isWanted = (chatId: string) => store.settings.get(chatId, inTerminal) === true;
  const shellOf = async (chatId: string): Promise<ShellLine | undefined> => (await own().list()).find((shell) => shell.chatId === chatId);

  function want(chatId: string, on: boolean): void {
    if (isWanted(chatId) === on) return;
    store.inOne(() => {
      store.settings.set(chatId, inTerminal, on || null);
      store.chats.tellAgain(chatId);
    });
  }

  /** What keeps this chat from it, for the person; null: nothing. */
  async function whyNot({ id, adapter, options, parentChatId, archivedAt }: Chat): Promise<string | null> {
    if (!mayOpen) return 'Whoever let you in here did so without a terminal.';
    const { sharesTerminal } = await abilitiesOf(adapter);
    if (!sharesTerminal) return 'The program of this agent cannot go on in a chat that is open here.';
    if (archivedAt !== null) return 'This chat is archived.';
    if (parentChatId !== null) return 'A subagent answers to its chat, so it has no terminal of its own.';
    if (options.permission === 'fenced') return 'A chat behind a fence has no terminal: what is typed there would not stand behind it.';
    if (isByKey(id)) return 'This chat is paid for by key. In a terminal nothing could hold it to its budget.';
    return null;
  }

  async function shut(chatId: string): Promise<void> {
    const shell = await shellOf(chatId);
    if (shell) await own().close(shell.id, true).catch((error) => { if (error.code !== 'no-shell') throw error; });
  }

  /** Resolves when the program in it has ended, or nobody waits for that any more. */
  function untilOver(shellId: string, gone: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const look = (all: ShellLine[]) => {
        if (all.find(({ id }) => id === shellId)?.state !== 'running') end();
      };
      const deaf = own().onList(look);
      const end = () => {
        deaf();
        gone.removeEventListener('abort', end);
        resolve();
      };
      gone.addEventListener('abort', end);
      own().list().then(look, (error) => { reject(error); end(); });
    });
  }

  async function show(chatId: string, input: unknown, gone: AbortSignal, isAgain: boolean): Promise<ToolAnswer> {
    const { projectId, folder, adapter } = store.chats.get(chatId)!;
    const openNow = async () => own().openBeside({ chatId, projectId, folder, name: await labelOf(adapter), run: RunSchema.parse(input) }).catch((error) => {
      // The runner says why. The chat goes on without it.
      if (!gone.aborted) want(chatId, false);
      throw error;
    });
    // An earlier core has opened it. If it is gone, it was closed meanwhile.
    // shortcut: a core that was killed in the few ms before it opened it leaves the chat without its terminal, until somebody opens that again; when that is ever met.
    const shell = isAgain ? await shellOf(chatId) : await openNow();
    if (shell) await untilOver(shell.id, gone);
    if (gone.aborted) return done;
    if (!ending.delete(chatId)) want(chatId, false);
    return done;
  }

  const calls = {
    'terminal/show': show,
    async 'terminal/press'(chatId: string, input: unknown, _gone: AbortSignal, isAgain: boolean): Promise<ToolAnswer | null> {
      // A key that was perhaps pressed is not pressed again.
      if (isAgain) return null;
      const shell = await shellOf(chatId);
      if (!shell) return { ok: false, text: '' };
      await own().press(shell.id, KeysSchema.parse(input).keys);
      return done;
    },
    async 'terminal/hold'(chatId: string, input: unknown): Promise<ToolAnswer> {
      const shell = await shellOf(chatId);
      if (shell) await own().holdKeys(shell.id, HoldSchema.parse(input).how);
      return done;
    },
    async 'terminal/end'(chatId: string): Promise<ToolAnswer> {
      const shell = await shellOf(chatId);
      if (shell?.state !== 'running') return done;
      ending.add(chatId);
      await own().end(shell.id).catch((error) => {
        ending.delete(chatId);
        throw error;
      });
      return done;
    },
  };

  return {
    isFor: (name: string): boolean => Object.hasOwn(calls, name),
    call: async (chatId: string, name: string, input: unknown, gone: AbortSignal, isAgain: boolean): Promise<ToolAnswer | null> => {
      try {
        return await calls[name as keyof typeof calls](chatId, input, gone, isAgain);
      } catch (error) {
        return { ok: false, text: (error as Error).message };
      }
    },
    async open(chatId) {
      const chat = store.chats.get(chatId)!;
      own();
      const why = await whyNot(chat);
      if (why !== null) refuse('cannot', why);
      const isComing = chat.turnId !== null || store.outbox.awaitsTurn(chatId) || store.outbox.next(chatId) !== null;
      if (chat.agentSession === null && chat.resumeFrom === null && !isComing) refuse('cannot', 'The agent has no session here yet. Send it a message first, then open its terminal.');
      want(chatId, true);
    },
    close(chatId) {
      want(chatId, false);
      // A runner that lives closes it when it goes.
      if (store.chats.get(chatId)!.runOver) shut(chatId).catch((error) => console.error(`The terminal beside chat ${chatId} could not be closed:`, error));
    },
    async wants(chatId) {
      if (!isWanted(chatId)) return false;
      const chat = store.chats.get(chatId)!;
      const why = await whyNot(chat);
      // It went back, and the agent's own program cannot: it comes again once a turn has gone on from there.
      if (why === null) return chat.resumeFrom === null && chat.agentSession !== null;
      want(chatId, false);
      if (chat.archivedAt === null) say(chatId, 'info', (say, said) => say('chat.terminalClosed', { why: said(why) }));
      return false;
    },
    async over(chatId, why) {
      ending.delete(chatId);
      if (why !== 'closed') want(chatId, false);
      if (!shells) return;
      if (!isWanted(chatId)) return shut(chatId);
      // It should have ended with its runner.
      const shell = await shellOf(chatId);
      if (shell?.state === 'running') await own().end(shell.id);
    },
    /** From now on there are terminals. Those that a core left which ended in the middle of closing them go now. */
    use(given: Shells): void {
      shells = given;
      const sweep = async () => {
        for (const { chatId } of await given.list()) if (chatId !== undefined && !isWanted(chatId) && store.chats.get(chatId)?.runOver !== false) await shut(chatId);
      };
      sweep().catch((error) => console.error('The terminals beside the chats could not be looked at:', error));
    },
  } satisfies BesideChats & NonNullable<ChatsPorts['terminal']> & Record<string, unknown>;
}
