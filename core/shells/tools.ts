import { z } from 'zod';

import { tool, type Tool } from '../agent-tools/tools.ts';
import type { AgentShells } from './for-agents.ts';

const word = z.string().trim().min(1);

/** To be made once for all chats. Beside, all of them: a server that starts, or a question to the person, holds up nothing else. */
export function shellTools(shells: AgentShells): { run: Tool[]; read: Tool[] } {
  const read = tool({
    name: 'terminal_read',
    says: 'The end of what a terminal printed. Without one: the list of terminals, and the saved commands and servers of the project.',
    shape: z.object({ terminal: word.max(100).optional() }),
    beside: true,
    run: ({ chat, input }) => shells.read(chat, input),
  });
  return {
    read: [read],
    run: [
      tool({
        name: 'terminal_run',
        says: 'Run a command in a terminal of the app, for a server or what the person should watch. It goes on after your turn. For all else use your own shell.',
        shape: z.object({
          command: word.max(4000).optional().describe('One line'),
          saved: word.max(200).optional().describe('In its place: the name of a saved command, such as a server'),
          terminal: word.max(100).optional().describe('One of yours that waits. Left out: a new one'),
          show: z.boolean().optional().describe('For the person to see it now'),
        }),
        beside: true,
        run: ({ chat, input, gone }) => shells.run(chat, input, gone),
      }),
      read,
      tool({
        name: 'terminal_end',
        says: 'End one of your terminals, and what runs in it.',
        shape: z.object({ terminal: word.max(100) }),
        beside: true,
        run: ({ chat, input }) => shells.end(chat, input),
      }),
    ],
  };
}
