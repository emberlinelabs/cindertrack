import type { Abilities } from '../../adapters/contract.ts';
import type { AgentOptions } from '../../protocol/commands.ts';
import { forAgent } from '../../protocol/efforts.ts';
import type { Store } from '../store/open.ts';

/** Steps to climb count only together with the one the chat stands at. */
export const sound = (options: AgentOptions): AgentOptions =>
  options.climbs !== undefined && !(options.climbs.length > 1 && options.effort !== null && options.climbs.includes(options.effort)) ? forAgent(options) : options;

/**
 * Writes down how the agent of a chat works from now on, and what it has to be told, within one step. Another model or effort without steps of its own
 * ends the climbing. `abilities` null: they are not known at this moment, and the next process has it.
 */
export function changeOptions(store: Store, chatId: string, part: Partial<AgentOptions>, abilities: Pick<Abilities, 'changeInChat'> | null, now: number): void {
  store.inOne(() => {
    const { options, runOver } = store.chats.get(chatId)!;
    const endsClimb = part.climbs === undefined && (part.effort !== undefined || part.model !== undefined);
    const next = sound({ ...(endsClimb ? forAgent(options) : options), ...part });
    store.chats.change(chatId, { options: next, ...(next.model !== options.model && { warmUntil: null }) });
    if (runOver) return;
    // A fence stands around a process from its beginning to its end.
    if (abilities?.changeInChat && (next.permission === 'fenced') === (options.permission === 'fenced')) store.outbox.command(chatId, { type: 'change', options: forAgent(part) }, now);
    else store.chats.change(chatId, { runStale: true });
  });
}
