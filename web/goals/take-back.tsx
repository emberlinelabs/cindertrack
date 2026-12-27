import { useState } from 'react';
import type { Goal, GoalLine } from '../../protocol/goals.ts';
import { act } from '../live/act.ts';
import { useLineTo } from '../live/machines.ts';
import { AskMore } from '../parts/ask-more.tsx';
import { Button } from '../parts/button.tsx';
import { Over } from '../parts/over.tsx';
import { t } from '../words/words.ts';
import './take-back.css';

/** The way back from a landing, and once it was taken, the way on. */
export function TakeBack({ goal: { id, round, back }, takesBack, landed }: { goal: GoalLine; takesBack: Goal['takesBack']; landed: NonNullable<Goal['landed']>['what'] }) {
  const isAway = useLineTo(id).is !== 'on';
  if (back === 'doing') return <p role="status">{t('goal.back.doing')}</p>;
  if (back === 'done') {
    const keeps = landed.back?.keeps;
    return (
      <div className="land-bar-acts">
        <span className="taken-back">{t('goal.back.done')}{keeps && `. ${t('goal.back.keeps', { server: keeps, into: landed.into ?? landed.branch })}`}</span>
        <AskMore kind="plain" about={t('goal.back.again')} keptAs={`again ${id}/${round}`} onSend={(text) => act({ type: 'goal-send-back', goalId: id, round, text })} />
      </div>
    );
  }
  if (!takesBack) return null;
  return (
    <div className="land-bar-acts">
      {/* what stands first goes to the other edge */}
      <span />
      <Over button={<Button label={t('goal.back.more')} off={isAway} />} kind="dialog" name={t('goal.back.more')} focus="always">
        {(close) => <Sure goalId={id} takesBack={takesBack} close={close} />}
      </Over>
    </div>
  );
}

/** What it will do, right over what does it. */
function Sure({ goalId, takesBack: { commits, into, server, others, keeps, seen }, close }: { goalId: string; takesBack: NonNullable<Goal['takesBack']>; close: () => void }) {
  const [wrong, setWrong] = useState('');
  const take = () => act({ type: 'goal-take-back', goalId, seen }).then(close, (error: Error) => setWrong(error.message));
  return (
    <div className="take-back">
      <p>{t('goal.back.does', { count: commits, into })}</p>
      {server && <p>{t('goal.back.pushes', { server })}{others > 0 && ` ${t('goal.back.others', { count: others })}`}</p>}
      {keeps && <p>{t('goal.back.keeps', { server: keeps, into })}</p>}
      {wrong &&<p role="alert">{wrong}</p>}
      <Button label={t('goal.back.do')} onPress={take} />
    </div>
  );
}
