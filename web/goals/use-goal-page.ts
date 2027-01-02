import { GoalSchema, type Goal } from '../../protocol/goals.ts';
import { useStamp } from '../crew/helpers.ts';
import { asksPerson } from '../crew/state.ts';
import { useKept } from '../frame/kept.ts';
import { usePlace } from '../frame/place.ts';
import { useAsked, type Asked } from '../live/use-asked.ts';
import { useChat, useGoal } from '../live/use-store.ts';

/** Its chat asks something, over the message box beside it: one button of a view is filled, and that is the one of the request. */
export function useStepsBack(leadChatId: string): boolean {
  const chat = useChat(leadChatId);
  const { view } = usePlace();
  return view !== 'all' && chat !== undefined && asksPerson(chat);
}

/** A goal with its proofs, files and work, read again when something of it that a person can see has changed. Null: there is none, and nothing is asked. */
export function useGoalPage(goalId: string | null): Asked<Goal> {
  const line = useGoal(goalId ?? '');
  const chat = useChat(line?.leadChatId ?? '');
  const helpers = useStamp(goalId ?? '');
  // Not at every act of the agent: the core looks at all files for each answer.
  const seen = line && JSON.stringify([line.state, line.round, line.known, line.changedAt, line.back, line.tried, line.used, chat?.state, helpers]);
  // One count for all who show it: what the button would do is for the files that stand above it.
  const [looks, setLooks] = useKept(`looks ${goalId}`, 0);
  const asked = useAsked(GoalSchema, goalId === null ? null : `/api/goals/${encodeURIComponent(goalId)}`, `${looks} ${seen}`);
  return { ...asked, again: () => setLooks(looks + 1) };
}
