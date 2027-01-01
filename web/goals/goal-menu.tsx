import { CalendarSync, CircleCheck, Ellipsis } from 'lucide-react';
import { useState } from 'react';
import { machineOf } from '../../protocol/machines.ts';
import { go } from '../frame/place.ts';
import { act } from '../live/act.ts';
import { tellFailed } from '../list/way-back.ts';
import { useGoal } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { Notice } from '../parts/notice.tsx';
import { useSchedules } from '../schedules/ask.ts';
import { useNewSchedule } from '../schedules/draft.ts';
import { cronOf } from '../schedules/when.ts';
import { t } from '../words/words.ts';

/** What one seldom does with a goal. One that is done can be done again, one that lands or was dropped has nothing of it. */
export function GoalMenu({ goalId }: { goalId: string }) {
  const goal = useGoal(goalId);
  const [isAsked, setAsked] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  const newSchedule = useNewSchedule();
  const schedules = useSchedules().value?.schedules;
  if (!goal || goal.state === 'landing' || goal.state === 'dropped') return null;
  const its = schedules?.find(({ opens }) => opens.kind === 'goal' && opens.goalId === goalId);
  const again: MenuItem[] = machineOf(goalId) !== null ? [] : its
    ? [{ label: t('goal.itsSchedule'), icon: CalendarSync, onPress: () => go({ view: 'schedules', id: its.id }) }]
    : [{
      label: t('goal.weekly'), icon: CalendarSync,
      onPress: () => newSchedule({
        projectId: goal.projectId, adapter: goal.adapter, name: goal.title.slice(0, 80), opens: { kind: 'goal', goalId, sameChat: false },
        begins: { kind: 'clock', cron: cronOf({ how: 'weekly', time: '09:00', day: new Date().getDay() }) },
      }),
    }];
  const isOver = goal.state === 'done';
  if (isOver && again.length === 0) return null;
  const end = () => void act({ type: 'goal-end', goalId, round: goal.round }).catch(tellFailed);
  const drop = async () => {
    setTrouble(null);
    await act({ type: 'goal-drop', goalId }).then(() => setAsked(false), (error: Error) => setTrouble(error.message));
  };
  return (
    <span className="goal-menu">
      <Menu button={<Button icon={Ellipsis} hint={t('goal.menu')} />} items={[...again, ...(isOver ? [] : ['line' as const, { label: t('goal.end'), icon: CircleCheck, onPress: end }, { label: t('goal.dropMore'), danger: true, onPress: () => { setTrouble(null); setAsked(true); } }])]} />
      <Dialog
        name={t('goal.dropAsk')}
        open={isAsked}
        onClose={() => setAsked(false)}
        answers={<><Button label={t('goal.dropNo')} onPress={() => setAsked(false)} /><Button label={t('goal.drop')} onPress={drop} /></>}
      >
        <p>{t('goal.dropWhat')}</p>
        {trouble && <Notice level="trouble">{trouble}</Notice>}
      </Dialog>
    </span>
  );
}
