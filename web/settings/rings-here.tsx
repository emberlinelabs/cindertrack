import { useEffect, useState } from 'react';
import { desktop, type Desktop } from '../frame/desktop.ts';
import { useDevice } from '../frame/device.ts';
import { addressOf } from '../frame/place.ts';
import { chime, speak } from '../rings/aloud.ts';
import { ringsHere, tryRing, turnRingsOff, turnRingsOn, type RingsState } from '../rings/rings.ts';
import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { Switch } from '../parts/switch.tsx';
import { said as inWords, t } from '../words/words.ts';
import { useSettings } from './ask.ts';
import { Leaf, Line, Part, Troubles } from './pieces.tsx';

/** The desktop app rings by itself, without a push service, and keeps for itself whether it does. */
function DesktopRings({ rings }: { rings: NonNullable<Desktop['rings']> }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [why, setWhy] = useState<string | null>(null);
  const failed = (error: Error) => setWhy(error.message);
  useEffect(() => void rings().then(setOn, failed), [rings]);
  return (
    <>
      {on !== null && <div className="leaf-switch"><Switch label={t('settings.rings.on')} on={on} onChange={(next) => { setWhy(null); void rings(next).then(setOn, failed); }} /></div>}
      {why && <Notice level="trouble" onClose={() => setWhy(null)}>{t(on === null ? 'settings.loadFailed' : 'settings.notSaved', { why })}</Notice>}
    </>
  );
}

/** Notifications: on this device, on or off where they can be, and else why not and what to do; what they are about; and what one hears of them. */
export function Notifications() {
  const settings = useSettings(null);
  const { answer, change } = settings;
  // Off until the truth is known, never on.
  const [state, setState] = useState<RingsState>('off');
  const [hasSound, setSound] = useDevice('ring-sound', false);
  const [hasVoice, setVoice] = useDevice('ring-voice', false);
  const [said, setSaid] = useState<{ level: 'info' | 'trouble'; text: string } | null>(null);
  useEffect(() => {
    let isMeant = true;
    void ringsHere().then((now) => isMeant && setState(now));
    return () => void (isMeant = false);
  }, []);

  async function turn(on: boolean): Promise<void> {
    setSaid(null);
    try {
      const why = on ? await turnRingsOn() : (await turnRingsOff(), null);
      if (why) setSaid({ level: 'trouble', text: t('settings.rings.notTried', { why: inWords(why) }) });
    } catch (error) {
      setSaid({ level: 'trouble', text: t('settings.rings.failed', { why: (error as Error).message }) });
    }
    setState(await ringsHere());
  }
  async function tryIt(): Promise<void> {
    const why = await tryRing().catch((error: Error) => error.message);
    setSaid(why ? { level: 'trouble', text: t('settings.rings.notTried', { why: inWords(why) }) } : { level: 'info', text: t('settings.rings.tried') });
  }
  return (
    <Leaf name={t('settings.rings.name')}>
      <Part name={t('settings.rings.here')}>
        {desktop?.rings ? <DesktopRings rings={desktop.rings} /> : state === 'on' || state === 'off' ? (
          <div className="leaf-switch"><Switch label={t('settings.rings.on')} on={state === 'on'} onChange={turn} /></div>
        ) : (
          <p className="leaf-words">
            {t(`settings.rings.${state}`)}
            {(state === 'home' || state === 'https') && <> <a className="leaf-link" href={addressOf({ view: 'settings', page: 'devices' })}>{t('settings.devices.name')}</a></>}
          </p>
        )}
        {state === 'on' && <Line name={t('settings.rings.test')}><Button label={t('settings.rings.try')} onPress={tryIt} /></Line>}
        {said && <Notice level={said.level} onClose={() => setSaid(null)}>{said.text}</Notice>}
      </Part>
      {answer && (
        <Part name={t('settings.rings.when')} note={t('settings.rings.whenNote')}>
          {(['asks', 'ready', 'failed', 'done'] as const).map((what) => (
            <div key={what} className="leaf-switch"><Switch label={t(`settings.rings.for.${what}`)} on={answer.values.ringsFor[what]} onChange={(on) => change(({ ringsFor }) => ({ set: { ringsFor: { ...ringsFor, [what]: on } } }))} /></div>
          ))}
          <div className="leaf-switch"><Switch label={t('settings.rings.hidden')} hint={t('settings.rings.hiddenNote')} on={answer.values.ringsHidden} onChange={(ringsHidden) => change({ set: { ringsHidden } })} /></div>
        </Part>
      )}
      <Part name={t('settings.rings.open')} note={t('settings.rings.openNote')}>
        <div className="leaf-switch"><Switch label={t('settings.rings.sound')} on={hasSound} onChange={(on) => { setSound(on); if (on) chime('asks'); }} /></div>
        <div className="leaf-switch"><Switch label={t('settings.rings.voice')} on={hasVoice} onChange={(on) => { setVoice(on); if (on) speak(t('settings.rings.example'), 'asks'); }} /></div>
      </Part>
      <Troubles settings={settings} />
    </Leaf>
  );
}
