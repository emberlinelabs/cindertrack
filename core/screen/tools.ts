import { z } from 'zod';

import { shownPages, type Show } from '../../protocol/screen.ts';
import { faultsIn } from '../../protocol/fault.ts';
import { LookSchema, type SettingValues } from '../../protocol/services.ts';
import { tool, type Answer, type Tool } from '../agent-tools/tools.ts';
import type { Chat } from '../store/chats.ts';
import type { Store } from '../store/open.ts';
import type { Became, Shows } from './shows.ts';

/** Every part of a look with what it can be, in one line each. */
const choices = (): string => {
  const { properties = {} } = z.toJSONSchema(LookSchema, { io: 'input' });
  const lines = Object.entries(properties).map(([name, its]) => {
    const { enum: some, type } = its as { enum?: string[]; type?: string };
    return `${name}: ${some ? some.join(' ') : type === 'boolean' ? 'true false' : 'the name of a font, or "" for ours'}`;
  });
  return `A look is an object of any of these:\n${lines.join('\n')}`;
};

/** How far agents may arrange what the person sees. */
export type Arranges = SettingValues['agentsScreen'];
/** Puts something before the person of this chat, and says for the agent what became of it. Never refuses: what was to be seen is there all the same. */
export type ShowTo = (chat: Chat, what: Show, closed?: boolean) => Promise<string>;

const words: Record<Became, string> = {
  shown: 'The person sees it now, beside the chat.',
  offered: 'The person has a button that opens it: their window has no room for it now, or they closed it.',
  later: 'Not open yet: it opens when they have this chat in the app. Say where it stands.',
  nobody: 'It could not be opened for the person. Say where it stands.',
};
const closing: Record<Became, string> = { shown: 'Closed.', offered: 'It stays: you did not open it, or the person is at it.', later: 'It is not open.', nobody: 'It is not open.' };

export interface ScreenPorts {
  store: Pick<Store, 'surfaces'>;
  shows: Pick<Shows, 'show'>;
  arranges(chat: Chat): Arranges;
  /** Whether this terminal is one that the agent of this chat may see. */
  hasTerminal(chat: Chat, id: string): Promise<boolean>;
  /** Whether the pages can show this file or folder, with its line or without. */
  hasFile(chat: Chat, name: string): Promise<boolean>;
}

export function screenOn({ store, shows, arranges, hasTerminal, hasFile }: ScreenPorts): { showTo: ShowTo; tools(chat: Chat): Tool[] } {
  const showTo: ShowTo = async (chat, what, closed = false) => {
    // Whoever works for another agent has nobody before them.
    if (chat.parentChatId !== null) return 'Only the agent the person talks to can open something for them. Say in your report what is worth seeing.';
    if (arranges(chat) === 'off') return 'The person does not want pages to be opened for them. Say where it stands.';
    return (closed ? closing : words)[await shows.show(chat.id, what, { closed })];
  };

  async function show(chat: Chat, { page: view, path, close }: { page: Show['view']; path?: string; close?: boolean }): Promise<Answer> {
    const no = (text: string): Answer => ({ ok: false, text: `Nothing was opened. ${text}` });
    if (view === 'terminal' && path !== undefined && !(await hasTerminal(chat, path))) return no(`There is no terminal "${path}" for you. terminal_read without one lists them.`);
    if (view === 'files' && path !== undefined && !(await hasFile(chat, path))) return no(`There is no file "${path}" that can be shown here.`);
    if (view === 'surface' && (path === undefined || store.surfaces.lines([path])[0]?.chatId !== chat.id)) return no('Give the id of a screen of this chat as path, as surface_put gave it.');
    return { ok: true, text: await showTo(chat, { view, ...(path !== undefined && { path }) }, close) };
  }

  const shape = z.object({
    page: z.enum(shownPages),
    path: z.string().min(1).max(4096).optional().describe('A file with its line, or the id of a terminal or surface'),
    close: z.boolean().optional(),
  });
  const own = 'Never open a browser or a window of their computer for that.';
  const made = (when: string) => tool({ name: 'screen_show', says: `Open a page of the app beside the chat ${when}. ${own}`, shape, run: ({ chat, input }) => show(chat, input) });
  const propose = tool({
    name: 'screen_propose',
    says: 'Suggest another look of the app when the person wishes for one: they try it and take it, or not. Empty: what there is.',
    shape: z.object({ look: z.unknown().optional() }),
    async run({ input: { look } }) {
      if (look === undefined) return { ok: true, text: choices() };
      const read = LookSchema.safeParse(look);
      if (!read.success) return { ok: false, text: `Nothing was suggested. ${faultsIn(read.error).join(' ')}` };
      if (Object.keys(read.data).length === 0) return { ok: false, text: `Nothing was suggested. ${choices()}` };
      return { ok: true, text: 'The person sees it in the chat and can try it. Nothing has changed until they take it; do not wait for that.' };
    },
  });
  const [asked, free] = [[made('when the person asks to see something'), propose], [made('whenever it helps the person to follow you'), propose]];
  return {
    showTo,
    tools: (chat) => (chat.parentChatId !== null || arranges(chat) === 'off' ? [] : arranges(chat) === 'free' ? free : asked),
  };
}
