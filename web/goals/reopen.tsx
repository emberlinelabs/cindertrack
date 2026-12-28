import { RotateCcw } from 'lucide-react';
import type { GoalLine } from '../../protocol/goals.ts';
import { idBeside } from '../../protocol/machines.ts';
import { useAgents } from '../chat/asked.ts';
import { boxHere } from '../chat/box-here.ts';
import { useChatPlace } from '../chat/chat-place.tsx';
import { writeDraft } from '../chat/draft.ts';
import { useChat, useGoal, useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';

/** Whether the next message of its chat may begin another round of it. One that was taken back has its own way on, on its page. */
export const mayReopen = (goal: GoalLine, round: number, goals: GoalLine[]): boolean =>
  goal.state === 'done' && goal.round === round && !goal.back && !goals.some(({ leadChatId, state }) => leadChatId === goal.leadChatId && state !== 'done' && state !== 'dropped');

/** Behind the line of the talk that says how a goal ended, whose id names the goal and the round (`endLine` in the core): the box is for the next one then. */
export function Reopen({ itemId }: { itemId: string }) {
  const { chatId, isPart } = useChatPlace();
  const [is, its, round] = itemId.split(':');
  return is === 'goal' && its && chatId && !isPart ? <Chip chatId={chatId} goalId={idBeside(chatId, its)} round={Number(round)} /> : null;
}

function Chip({ chatId, goalId, round }: { chatId: string; goalId: string; round: number }) {
  const goal = useGoal(goalId);
  const { goals } = useLists();
  const chat = useChat(chatId);
  const agent = useAgents(chat?.projectId ?? '')?.agents.find(({ id }) => id === chat?.adapter);
  // An agent in its own terminal hears of a goal only as it begins.
  if (!chat || !goal || !mayReopen(goal, round, goals) || agent?.abilities.seen === 'terminal') return null;
  const isBusy = chat.state === 'working' || chat.state === 'asking';
  const waits = isBusy ? t('box.notNow.turn') : chat.background.length > 0 ? t('box.notNow.background') : undefined;
  const reopen = () => {
    writeDraft(chatId, (one) => ({ ...one, goal: undefined, again: { goalId, round } }));
    // At once: a phone shows its keyboard only in the press itself.
    boxHere()?.focus();
  };
  return <Button icon={RotateCcw} label={t('goal.reopen')} hint={waits} off={waits !== undefined} onPress={reopen} />;
}
