import { useState } from 'react';
import type { Goal } from '../../protocol/goals.ts';
import { visible } from '../../protocol/visible.ts';
import { act } from '../live/act.ts';
import { useLineTo } from '../live/machines.ts';
import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { Options } from '../parts/options.tsx';
import { KeptWords } from '../parts/own-words.tsx';
import { t } from '../words/words.ts';

type One = NonNullable<Goal['decided']>[number];

/** What its agent went on with because nobody answered. Another answer sends the goal back, or begins its next round. */
export function Decided({ goal: { id, state, decided = [] } }: { goal: Goal }) {
  if (decided.length === 0) return null;
  const canChange = state !== 'landing' && state !== 'dropped';
  return (
    <section className="goal-decided">
      <h3>{t('goal.decided')}</h3>
      <ul>{decided.map((one) => <Line key={one.id} goalId={id} one={one} canChange={canChange} />)}</ul>
    </section>
  );
}

function Line({ goalId, one: { id, question, answer, options }, canChange }: { goalId: string; one: One; canChange: boolean }) {
  const isAway = useLineTo(goalId).is !== 'on';
  const [isOpen, setOpen] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  const send = (text: string) => act({ type: 'goal-decide-anew', goalId, decidedId: id, text });
  async function press(text: string): Promise<void> {
    setTrouble(null);
    await send(text).catch((error: Error) => setTrouble(error.message));
  }
  return (
    <li>
      <p><bdi>{visible(question)}</bdi></p>
      <p className="taken"><bdi>{visible(answer)}</bdi></p>
      {canChange && <Button kind="bare" label={t('goal.change')} on={isOpen} onPress={() => setOpen(!isOpen)} />}
      {isOpen && canChange && (
        <Options about={question} options={options.filter((option) => option !== answer).map((option) => ({ id: option, label: option }))} off={isAway} onPick={press}>
          <KeptWords about={t('ask.otherAnswer')} keptAs={`decided ${goalId}/${id}`} off={isAway} onSend={send} />
        </Options>
      )}
      {trouble && <Notice level="trouble" onClose={() => setTrouble(null)}>{t('goal.notAnswered', { why: trouble })}</Notice>}
    </li>
  );
}
