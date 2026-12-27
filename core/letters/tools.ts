import { z } from 'zod';

import { tool, type Tool } from '../agent-tools/tools.ts';
import type { Chat } from '../store/chats.ts';
import type { Letters } from './letters.ts';

const id = z.string().trim().min(1).max(100);
const long = z.string().trim().min(1).max(20_000);

/** To be made once for all chats. Which of them a chat has follows from what the person allows in its project. */
export function letterTools(letters: Letters): (chat: Chat) => Tool[] {
  const reads: Tool[] = [
    tool({
      name: 'chat_list',
      says: 'The other chats of the person in this project, with their ids and how they stand.',
      shape: z.object({ find: z.string().max(200).optional().describe('Words in the name or in what was said') }),
      beside: true,
      run: async ({ chat, input }) => letters.list(chat, input),
    }),
    tool({
      name: 'chat_read',
      says: 'The end of what was said in another chat.',
      shape: z.object({ chat: id, before: z.number().int().optional().describe('For what stands before: the number the last answer gave') }),
      beside: true,
      run: ({ chat, input }) => letters.read(chat, input),
    }),
    tool({
      name: 'chat_wait',
      says: 'Wait until another chat is at rest, and get the last its agent said.',
      shape: z.object({ chat: id }),
      beside: true,
      run: ({ chat, input, gone }) => letters.wait(chat, input, gone),
    }),
  ];
  const writes: Tool[] = [
    tool({
      name: 'chat_write',
      says: 'Send a message to another chat. Its agent knows nothing of yours, and is told that you wrote it and not the person.',
      shape: z.object({ chat: id, text: long }),
      run: ({ chat, input }) => letters.write(chat, input),
    }),
  ];
  const own = {
    name: z.string().max(400).optional(),
    state: z.string().max(400).optional().describe('How your own chat stands, in a few words of the person\'s language; "" for none'),
  };
  // Strict: whoever names another chat must not find their own renamed.
  const changeOwn = tool({ name: 'chat_change', says: 'Name your chat, or say how it stands.', shape: z.strictObject(own), run: ({ chat, input }) => letters.change(chat, input) });
  const changeAny = tool({
    name: 'chat_change',
    says: 'Name a chat, put one away, or say how your own stands.',
    shape: z.object({ chat: id.optional().describe('Left out: your own'), ...own, away: z.boolean().optional().describe('Put another chat away') }),
    run: ({ chat, input }) => letters.change(chat, input),
  });
  const propose = tool({
    name: 'chat_propose',
    says: 'Propose work that is not part of what you were asked for. The person begins a new chat with it, or drops it.',
    shape: z.object({ tasks: z.array(z.object({ title: z.string().trim().min(1).max(200), prompt: long.describe('Whole: the new chat knows nothing of this one') })).min(1).max(6) }),
    run: async ({ chat, input }) => letters.propose(chat, input),
  });
  const all = { off: [], read: [...reads, changeOwn, propose], write: [...reads, ...writes, changeAny, propose] };
  // A helper is its parent's, and speaks with that.
  return (chat) => (chat.parentChatId === null ? all[letters.reachOf(chat.projectId)] : []);
}
