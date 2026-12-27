import type { Outgoing } from '../../protocol/commands.ts';
import type { ChatLine } from '../../protocol/wire.ts';

/** What was sent to an agent at rest: it is on its way, and stands in the talk until its row comes. All else in the queue waits over the box. */
export function goingNow(chat: Partial<Pick<ChatLine, 'state' | 'queue' | 'queueHeld'>> | undefined): Outgoing | null {
  const first = chat?.queue?.[0];
  return first && !first.later && !first.changing && !chat.queueHeld && chat.state !== 'working' && chat.state !== 'asking' ? first : null;
}

/** Whether a message that waits can go into the turn that runs: the agent would read a command as words, and one for later has its own time. */
export const goesInto = ({ text, later }: Outgoing): boolean => !text.startsWith('/') && !later;
