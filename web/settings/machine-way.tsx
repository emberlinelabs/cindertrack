import type { Machine, MachineWay as Way, MachineWish } from '../../protocol/machines.ts';
import { Choice } from '../parts/choice.tsx';
import { t } from '../words/words.ts';

/** Nobody has said yet how one works there, and it has no CinderTrack that would say it. */
export const isUndecided = ({ way, state }: Machine): boolean => way === null && (state === 'no-node' || state === 'no-app');

/** How one works on another computer: with a CinderTrack there, or over ssh alone. It can be changed at any time, and the projects of the other way are kept. */
export function MachineWay({ machine, wish }: { machine: Machine; wish: (what: MachineWish) => Promise<unknown> }) {
  const ways = (['app', 'ssh'] as const).map((value) => ({ value, label: t(`settings.machineWay.${value}`), hint: t(`settings.machineWay.${value}Why`) }));
  return (
    <>
      <Choice<Way | ''> name={t('settings.machineWay.ask', { machine: machine.name })} value={machine.way ?? ''} options={ways} onChange={(way) => way !== '' && void wish({ do: 'way', way })} />
      <small>{t('settings.machineWay.later')}</small>
    </>
  );
}
