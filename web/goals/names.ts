import type { GoalLine } from '../../protocol/goals.ts';
import { AgentsSchema, type Agents } from '../../protocol/services.ts';
import { isAtWork } from '../crew/state.ts';
import { useAnswer } from '../live/answers.ts';
import { useLists } from '../live/use-store.ts';
import { logos } from '../parts/logos/index.ts';

/** What a person calls an agent at work: its model, as the agent itself names it. */
export function nameIn(agents: Agents | null, { adapter, model }: { adapter: string; model: string | null }): string {
  const agent = agents?.agents.find(({ id }) => id === adapter);
  const known = agent?.models.find(({ id, runsAs }) => id === model || runsAs === model);
  return known?.label ?? model ?? agent?.label ?? logos[adapter]?.name ?? adapter;
}

export function useNames(): (one: { adapter: string; model: string | null }) => string {
  const { value } = useAnswer(AgentsSchema, '/api/agents');
  return (one) => nameIn(value, one);
}

/** The same alone, for a place that cannot ask by itself. */
export const ModelName = (one: { adapter: string; model: string }): string => useNames()(one);

/** Whether other agents work for this chat. Without them nobody has to be told apart, so no marks are drawn. */
export const useHasHelpers = (chatId: string): boolean => useLists().chats.some((chat) => chat.parentChatId === chatId);

/** It is not over, and nobody works on it any more: its agent ended its turn without a word on whether it is done. */
export function useIsLeft({ state, doing, leadChatId }: GoalLine): boolean {
  const { chats } = useLists();
  if (state !== 'working' || doing) return false;
  const its = chats.filter(({ id, parentChatId }) => id === leadChatId || parentChatId === leadChatId);
  return its.length > 0 && its.every((chat) => !isAtWork(chat) && chat.state !== 'asking' && chat.queue.length === 0);
}
