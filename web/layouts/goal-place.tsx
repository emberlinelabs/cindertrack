import { Piece } from '../frame/pieces.tsx';
import { go } from '../frame/place.ts';
import { useLayout } from './layout.ts';

/** Whether the goals of a chat stand under its talk, so that one can be led to them there. */
export const useGoalsStandHere = (): boolean => useLayout() === 'inline';

/** In the talk: the goals of the chat stand here (`inline`), or in the panel beside it. */
export function ChatGoalsHere({ chatId }: { chatId: string }) {
  return useGoalsStandHere() ? <Piece is="ChatGoals" chatId={chatId} /> : null;
}

/** Where an agent opened a goal: one line that leads to it (`beside`). In `inline` the list under the talk says it. */
export function GoalMention({ goalId }: { goalId: string }) {
  return useLayout() === 'beside' ? <Piece is="GoalMention" goalId={goalId} /> : null;
}

/** Opens it where it has its place: in the talk, in the panel, or on a phone as a page of its own. */
export const openGoal = (goalId: string): void => go({ view: 'goal', goalId });
