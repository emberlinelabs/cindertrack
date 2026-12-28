import { useState } from 'react';
import type { GoalLine } from '../../protocol/goals.ts';
import { visible } from '../../protocol/visible.ts';
import { Missing, Pictures, useSeeFirst } from '../chat/pictures.tsx';
import { useKept } from '../frame/kept.ts';
import { act } from '../live/act.ts';
import { useLineTo } from '../live/machines.ts';
import { AskedText } from '../parts/asked-text.tsx';
import { Button } from '../parts/button.tsx';
import { Code } from '../parts/code.tsx';
import { Notice } from '../parts/notice.tsx';
import { Options } from '../parts/options.tsx';
import { KeptWords } from '../parts/own-words.tsx';
import { moment, t } from '../words/words.ts';
import { InWay } from './in-way.tsx';
import { useNames } from './names.ts';
import { useStepsBack } from './use-goal-page.ts';

/** What was answered here last, and in which round, so that a wrong press stays in view after the question is gone. */
export const useAnswered = (goalId: string) => useKept<{ text: string; round: number } | null>(`answered ${goalId}`, null);

/** The question of a goal with its answers, wherever the goal stands. `leads`: its first answer is the act that is due in this view. */
export function GoalQuestion({ goal, leads }: { goal: GoalLine; leads: boolean }) {
  const stepsBack = useStepsBack(goal.leadChatId);
  const nameOf = useNames();
  // A new question begins anew: words typed for the old one are no answer to it.
  return goal.question && <Asked key={goal.question.id} goalId={goal.id} round={goal.round} question={goal.question} agent={nameOf(goal)} leads={leads && !stepsBack} />;
}

function Asked({ goalId, round, question, agent, leads }: { goalId: string; round: number; agent: string; question: NonNullable<GoalLine['question']>; leads: boolean }) {
  const isAway = useLineTo(goalId).is !== 'on';
  const [trouble, setTrouble] = useState<string | null>(null);
  const [, setAnswered] = useAnswered(goalId);
  const name = `${goalId}/${round}`;
  const seeing = useSeeFirst(question, name);
  const count = seeing.pictures.length - seeing.missing.length;

  async function send(text: string): Promise<void> {
    await act({ type: 'goal-answer', goalId, questionId: question.id, text });
    setAnswered({ text, round });
  }
  async function press(text: string): Promise<void> {
    setTrouble(null);
    await send(text).catch((error: Error) => setTrouble(error.message));
  }
  const { text, command, recommends, goesOnAt } = question;
  const due = recommends ?? question.options[0];
  const answers = (
    <>
      <Options about={text} options={question.options.map((option) => ({ id: option, label: option }))} due={leads ? due : undefined} advised={recommends === undefined ? [] : [recommends]} off={isAway} onPick={press}>
        <KeptWords about={t('ask.otherAnswer')} keptAs={`answer ${goalId}/${question.id}`} off={isAway} onSend={send} />
      </Options>
      <InWay goalId={goalId} />
      {recommends !== undefined && goesOnAt !== undefined && (
        <p className="goal-question-advice">
          {t('goal.goesOnAlone', { agent, time: moment(goesOnAt) })}
          <Button kind="bare" label={t('goal.waitForMe')} off={isAway} onPress={() => act({ type: 'goal-wait', goalId, questionId: question.id })} />
        </p>
      )}
      {isAway && <p className="goal-question-away">{t('ask.away')}</p>}
      {trouble && <Notice level="trouble" onClose={() => setTrouble(null)}>{t('goal.notAnswered', { why: trouble })}</Notice>}
    </>
  );
  // The words of a question about a command end with it: here it is drawn as what it is.
  const isOfCommand = command !== undefined && text.endsWith(command);
  return (
    <div className="goal-question">
      <AskedText text={isOfCommand ? text.slice(0, -command.length).trimEnd() : text} />
      {isOfCommand && <Code text={command} wraps />}
      {count > 0 && <Button kind="bare" label={t('ask.seePictures', { count })} onPress={seeing.open} />}
      {!seeing.isOpen && <><Missing pictures={seeing.missing} />{answers}</>}
      <Pictures name={name} title={visible(question.text)} seeing={seeing}>{answers}</Pictures>
    </div>
  );
}
