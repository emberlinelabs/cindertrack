import { WifiOff } from 'lucide-react';
import { z } from 'zod';
import type { MachineWish } from '../../protocol/machines.ts';
import { Brand } from '../frame/brand.tsx';
import { go } from '../frame/place.ts';
import { ask } from '../live/ask.ts';
import { here } from '../live/here.ts';
import { programThere } from '../live/key.ts';
import { useMachineOf } from '../live/machines.ts';
import { useLineState } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { moment, t } from '../words/words.ts';
import { isThisComputer } from './code.ts';
import './sign-in.css';

const again = () => here().connection.connect();

/** The line is gone: what stands here is old, and nothing is lost. */
export function AwayNotice() {
  const line = useLineState();
  if (line.is !== 'away') return null;
  return (
    <div className="away-notice">
      <Notice level="info" icon={WifiOff} name={t('frame.awaySince', { time: moment(line.since) })} answers={<Button label={t('frame.connectNow')} onPress={again} />}>{t('frame.awayWhy')}{isThisComputer() && <> {t('frame.startHere')} <code dir="ltr">{programThere()} start</code></>}</Notice>
    </div>
  );
}

/** Another computer is out of reach, or waits for a word of the person. `beside`: a chat or project that lives there. */
export function MachineNotice({ beside }: { beside: string }) {
  const machine = useMachineOf(beside);
  const line = useLineState();
  // That this page itself has no line says more.
  if (!machine || machine.state === 'on' || line.is === 'away') return null;
  const { id, name, state, seenAt } = machine;
  const isAway = state === 'away' || state === 'connecting';
  const connect = () => ask(z.unknown(), `/api/machines/${id}`, { method: 'POST', body: { do: 'again' } satisfies MachineWish }).then(() => {}, () => {});
  return (
    <div className="away-notice">
      <Notice
        level="info" icon={WifiOff} name={isAway && seenAt !== null ? t('frame.machineAway', { machine: name, time: moment(seenAt) }) : t('frame.machineWaits', { machine: name })}
        answers={isAway ? <Button label={t('frame.connectNow')} off={state === 'connecting'} onPress={connect} /> : <Button label={t('frame.seeMachine')} onPress={() => go({ view: 'settings', page: 'machines' })} />}
      >
        {t(isAway ? 'frame.machineAwayWhy' : 'frame.machineWaitsWhy')}
      </Notice>
    </div>
  );
}

/** Before anything was there to be shown. */
export function NoCore() {
  return (
    <main className="sign-in">
      <Brand />
      <h1>{t('frame.noCore')}</h1>
      <p>{t('frame.noCoreWhy')}</p>
      {isThisComputer() && <p>{t('frame.startHere')} <code dir="ltr">{programThere()} start</code></p>}
      <Button label={t('frame.connectNow')} onPress={again} />
    </main>
  );
}
