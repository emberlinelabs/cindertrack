import { GoalMention } from '../layouts/goal-place.tsx';
import { useLists } from '../live/use-store.ts';
import { useChatPlace } from './chat-place.tsx';

/** The place of a goal where the agent opened it. The act knows only its title. */
export function GoalLineHere({ title }: { title: string }) {
  const { chatId } = useChatPlace();
  const goal = useLists().goals.findLast((one) => one.leadChatId === chatId && one.title === title);
  return goal ? <GoalMention goalId={goal.id} /> : null;
}
