import { useRef } from 'react';
import { AwakeSchema, type Awake } from '../../protocol/more-settings.ts';
import { useAnswer } from '../live/answers.ts';
import { Switch } from '../parts/switch.tsx';
import { useSettings } from '../settings/ask.ts';
import { t } from '../words/words.ts';

const useAwake = (): Awake | null => useAnswer(AwakeSchema, '/api/awake').value;
/** What will be true at an hour when nothing else runs: only `always` holds the computer then. */
const atThatHour = ({ setting, state }: Awake): string => t(state === 'cannot' ? 'schedule.awakeCannot' : setting === 'always' ? 'schedule.awakeAlways' : 'schedule.awakeNot');

export function AwakeWords() {
  const awake = useAwake();
  return awake && atThatHour(awake);
}

/** Beside the time of a schedule: whether the computer will be awake then, and the switch of the whole computer that decides it. */
export function AwakeSwitch() {
  const awake = useAwake();
  const { change, trouble } = useSettings(null);
  // Off again it is what it was before, here.
  const before = useRef<'never' | 'working'>('working');
  if (!awake) return null;
  const { setting, state } = awake;
  if (setting !== 'always') before.current = setting;
  return (
    <>
      <Switch
        label={t('schedule.awake')} hint={atThatHour(awake)} on={setting === 'always'} off={state === 'cannot' ? atThatHour(awake) : undefined}
        onChange={(on) => void change({ set: { keepAwake: on ? 'always' : before.current } })}
      />
      {trouble && <small role="alert">{t('settings.notSaved', { why: trouble })}</small>}
    </>
  );
}
