import type { OwnGoal } from '../../protocol/wire.ts';
import { plain } from '../plain.ts';
import type { Chat } from './chats.ts';

/** So much of its words and of its reason goes to every page with each change of the chat. */
const mostShown = 300;

/** What the line of a chat shows of the goal its agent told of. One without `stands` was kept by an older version: whether it still holds, nobody knows. */
export function ownGoalOf(told: Chat['nativeGoal']): OwnGoal | undefined {
  if (!told?.text || !told.stands) return undefined;
  const { text, stands, reason, used, cap } = told;
  return { text: plain(text, mostShown), stands, ...(reason && { reason: plain(reason, mostShown) }), ...(used !== undefined && { used }), ...(typeof cap === 'number' && { cap }) };
}
