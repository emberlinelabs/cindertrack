import type { Abilities, Adapter } from '../../adapters/contract.ts';
import type { Outgoing, StartInput } from '../../protocol/commands.ts';
import type { AgentEvent } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import type { ShellLine } from '../../protocol/shells.ts';
import { inShell } from '../../runner/mcp.ts';
import type { Terminals } from '../chats/act.ts';
import type { Voice } from '../chats/queue.ts';
import { refuse } from '../chats/refuse.ts';
import { startFor, type StartPorts } from '../chats/start.ts';
import { inTurn } from '../goals/check-run.ts';
import type { Route } from '../http.ts';
import type { Shells } from '../shells/shells.ts';
import type { Chat } from '../store/chats.ts';

export interface TerminalsPorts extends StartPorts {
  now(): number;
  adapterOf(id: string): Promise<Adapter>;
  /** Without a runner the agent gets its tools from the core itself, with a right that is good for one run. */
  doorOf(chatId: string): { address: string; token: string };
  heard(chatId: string, event: AgentEvent): Promise<void>;
  say(chatId: string, level: 'info' | 'warning', words: () => string): void;
}

/** The setting of a chat with the id of its shell. */
const name = 'terminal';

/**
 * Chats with an agent that has only a screen. Each holds a terminal (`shells/`), and all that is known of the agent is whether its program
 * runs: that is one turn. There is no runner, and what is written in the terminal never comes into the rows.
 * shortcut: a program that waits for the person counts as at work, until a card can name a file in which it says how it stands.
 */
export function terminalsOn(ports: TerminalsPorts): Terminals & {
  routes: Route[];
  use(shells: Shells): void;
  shellOf(chatId: string): string | null;
  isHeld(chatId: string): boolean;
  close(): void;
} {
  const { store, now, adapterOf, heard, say } = ports;
  /** Chats whose program runs, by their shell. */
  const running = new Map<string, string>();
  const inLine = inTurn();
  let shells: Shells | null = null;
  let deaf = () => {};
  let isClosed = false;

  const shellOf = (chatId: string) => (store.settings.get(chatId, name) as string | null) ?? null;
  const own = () => shells ?? refuse('cannot', 'There are no terminals here.');

  function tell(chatId: string, ...events: AgentEvent[]): void {
    store.inOne(() => {
      const { epoch, runnerSeq } = store.chats.get(chatId)!;
      store.foldEvents(chatId, epoch, events.map((event, index) => ({ seq: runnerSeq + index + 1, at: now(), event })));
      for (const event of events) heard(chatId, event).catch((error) => console.error(`What the terminal of chat ${chatId} told could not be worked on:`, error));
    });
  }

  function over(chatId: string, how: Extract<AgentEvent, { type: 'turn-over' }>['how'], error?: string): void {
    const { turnId } = store.chats.get(chatId) ?? {};
    if (turnId) tell(chatId, { type: 'turn-over', turnId, how, ...(error && { error: { code: 'agent-error', text: error } }) });
  }

  function started(chat: Chat, abilities: Abilities): StartInput {
    const { offers = [], ...start } = startFor(ports, chat, abilities);
    if (offers.length === 0) return start;
    const door = ports.doorOf(chat.id);
    return { ...start, tools: { ...door, names: offers.map(({ name }) => name) }, environment: { ...start.environment, ...(abilities.tools === 'command' && inShell(door)) } };
  }

  function look(list: ShellLine[]): void {
    if (isClosed) return;
    for (const [shellId, chatId] of [...running]) {
      const shell = list.find(({ id }) => id === shellId);
      if (shell?.state === 'running') continue;
      running.delete(shellId);
      if (!shell) over(chatId, 'stopped');
      else if (shell.state === 'lost') over(chatId, 'lost');
      else if (shell.exitCode === 0) over(chatId, 'done');
      // Ended by a signal, as by Ctrl+C.
      else if (shell.exitCode === 130 || shell.exitCode === 143) over(chatId, 'stopped');
      else over(chatId, 'failed', `${shell.name} has ended with code ${shell.exitCode}.`);
    }
  }

  async function run(chatId: string, message: Outgoing): Promise<void> {
    // The same once more, after a line broke.
    if (store.rowsOf(chatId, [message.id]).length > 0) return;
    const chat = store.chats.get(chatId)!;
    if (chat.turnId) refuse('cannot', 'This agent is at work in its terminal. Write to it there.');
    const words: AgentEvent = { type: 'words', itemId: message.id, who: 'person', full: message.text, ...(message.files.length > 0 && { files: message.files }) };
    try {
      const { label, abilities, screen } = await adapterOf(chat.adapter);
      const { agentSession, tookMessage, ...command } = screen!(started(chat, abilities), message);
      const before = shellOf(chatId);
      if (before) await own().close(before, true).catch(() => {});
      const shell = await own().openAgent({ projectId: chat.projectId, folder: chat.folder, name: label, run: command });
      store.settings.set(chatId, name, shell.id);
      running.set(shell.id, chatId);
      tell(chatId, { type: 'turn-began', turnId: `terminal-${newId()}` }, words, ...(agentSession === null ? [] : [{ type: 'identity' as const, agentSession }]));
      if (!tookMessage) say(chatId, 'info', () => `${label} works in its terminal and was not given this message: write it there.`);
      look(await own().list());
    } catch (error) {
      if (!store.chats.get(chatId)!.turnId) tell(chatId, words);
      say(chatId, 'warning', () => (error as Error).message);
    }
  }

  return {
    holds: (chatId) => shellOf(chatId) !== null,
    begin: (chatId, message) => inLine(chatId, () => run(chatId, message)),
    send: (chatId, message) => inLine(chatId, () => run(chatId, message)),
    stop: (chatId) => inLine(chatId, async () => {
      if (!store.chats.get(chatId)!.turnId) return;
      await own().close(shellOf(chatId) ?? '', true).catch((error) => { if (error.code !== 'no-shell') throw error; });
      look(await own().list());
    }),
    shellOf,
    isHeld: (chatId) => [...running.values()].includes(chatId),
    /** From now on terminals can be opened, and those of an earlier core are looked after again. */
    use(given) {
      shells = given;
      deaf = given.onList(look);
      for (const { id } of store.chats.lines()) {
        const shellId = shellOf(id);
        if (shellId && store.chats.get(id)!.turnId) running.set(shellId, id);
      }
      if (running.size > 0) given.list().then(look).catch((error) => console.error('The terminals of the chats could not be looked at:', error));
    },
    close() {
      isClosed = true;
      deaf();
    },
    routes: [{
      method: 'GET', path: '/api/chats/:id/terminal', for: 'device',
      /** The shell to open at `/shells/<id>`; null: this chat has none, or it was closed. */
      run: async ({ params }) => {
        const shellId = shellOf(params.id!);
        return { body: { shell: shellId ? ((await own().list()).find(({ id }) => id === shellId) ?? null) : null } };
      },
    }],
  } satisfies ReturnType<typeof terminalsOn>;
}
