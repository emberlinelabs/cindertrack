import { WifiOff } from 'lucide-react';
import { useEffect, useState } from 'react';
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
import { Mark } from '../parts/mark.tsx';
import { Notice } from '../parts/notice.tsx';
import { moment, t } from '../words/words.ts';
import { isThisComputer } from './code.ts';
import './sign-in.css';

const again = () => here().connection.connect();

/** Most lines stand before one could read that they are missing, and what comes and goes at once only flickers. */
const seenAfter = 300;

/** A try is under way that somebody waits for: of the first one only once it takes a while. */
export function useReconnecting(): boolean {
  const line = useLineState();
  const isFirst = line.is === 'new' || (line.is === 'away' && line.trying === 'first');
  const [isSlow, setSlow] = useState(false);
  useEffect(() => {
    if (!isFirst) return;
    const timer = setTimeout(() => setSlow(true), seenAfter);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [isFirst]);
  return isFirst ? isSlow : line.is === 'away' && line.trying === 'again';
}

/** The line is gone: what stands here is old, and nothing is lost. */
export function AwayNotice() {
  const line = useLineState();
  const isTrying = useReconnecting();
  if (line.is !== 'away' || line.trying === 'first')
    return isTrying ? <div className="away-notice"><Notice level="info" icon={<Mark state="working" />}>{t('frame.reconnecting')}</Notice></div> : null;
  return (
    <div className="away-notice">
      <Notice level="info" icon={isTrying ? <Mark state="working" /> : WifiOff} name={isTrying ? t('frame.reconnecting') : t('frame.awaySince', { time: moment(line.since) })} answers={<Button label={t('frame.connectNow')} off={isTrying} onPress={again} />}>{t('frame.awayWhy')}{isThisComputer() && <> {t('frame.startHere')} <code dir="ltr">{programThere()} start</code></>}</Notice>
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
        {t(!isAway ? 'frame.machineWaitsWhy' : machine.way === 'ssh' ? 'hands.away' : 'frame.machineAwayWhy')}
      </Notice>
    </div>
  );
}

/** Before anything was there to be shown. */
export function NoCore() {
  const isTrying = useReconnecting();
  return (
    <main className="sign-in">
      <Brand />
      <h1>{t('frame.noCore')}</h1>
      <p>{t('frame.noCoreWhy')}</p>
      {isThisComputer() && <p>{t('frame.startHere')} <code dir="ltr">{programThere()} start</code></p>}
      <Button label={t('frame.connectNow')} busy={isTrying && t('frame.reconnecting')} onPress={again} />
    </main>
  );
}
