import { X } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { z } from 'zod';
import { useDevice } from '../frame/device.ts';
import { go, usePlace } from '../frame/place.ts';
import { ask } from '../live/ask.ts';
import { useGuest } from '../live/guest.ts';
import { Button } from '../parts/button.tsx';
import { Card } from '../parts/card.tsx';
import { ShareBar } from '../parts/share-bar.tsx';
import { said, share, t } from '../words/words.ts';
import { useAppUpdate } from './app-update.ts';
import { useRestart } from './newer.tsx';
import './update-card.css';

/** A newer version of CinderTrack, in the corner of every page: brought and started from here, as on the page of the settings, which says it itself. */
export function UpdateCard() {
  const place = usePlace();
  // Not only unseen there: whoever comes back from that page finds what was pressed on it.
  return place.view === 'settings' && place.page === 'server' ? null : <Newer />;
}

function Newer() {
  const guest = useGuest();
  const { value } = useRestart(!guest);
  const app = useAppUpdate(10_000);
  /** What this device has put away: a version, or "2.1.0 ready" and "2.1.0 failed", for each of these is told once more. */
  const [heard, setHeard] = useDevice<string | null>('newer', null);
  const card = useRef<HTMLElement>(null);
  if (!value || value.needed) return null;

  const { newer, press, under } = value;
  const next = under ? null : (app?.now.next ?? null);
  const version = (under ?? next ?? newer)?.version;
  if (!version) return null;
  const failed = !under && !next && value.failed?.version === version ? value.failed : null;
  // It had taken over and was sent back: the line at the foot of the list says that.
  if (failed?.why === null) return null;
  const news = failed || next?.step === 'failed' ? `${version} failed` : next?.step === 'ready' ? `${version} ready` : version;
  if (heard === news || (news === version && heard?.split(' ')[0] === version)) return null;
  const hear = () => setHeard(news);
  // The button goes with its step: the keyboard stays at the card. And whoever presses wants to see what comes of it, whatever was put away before.
  const stay = (how: () => Promise<unknown>) => async () => { setHeard(null); card.current?.focus(); await how(); };

  let name = t('settings.newer.out', { version });
  let note: ReactNode = press && t('settings.newer.comesBack');
  let act: ReactNode = null;
  if (under) {
    name = t(`settings.newer.${under.step}`, { version });
    note = t('settings.newer.agentsGoOn');
  } else if (next) {
    name = t(next.step === 'failed' ? 'settings.newer.notBrought' : 'settings.newer.app', { version });
    note = next.step === 'failed' ? <bdi>{next.why}</bdi> : next.step === 'ready' && t(app!.now.endsWork ? 'settings.newer.agentsEnd' : 'settings.newer.agentsGoOn');
    if (next.step === 'ready') act = <Button label={t('settings.newer.restart')} onPress={stay(() => app!.ask('restart'))} />;
    else if (next.step !== 'fetching') act = <Button label={t(next.step === 'failed' ? 'state.tryAgain' : 'file.download')} onPress={stay(() => app!.ask('fetch'))} />;
  } else if (press) {
    if (failed) [name, note] = [t('settings.newer.notBrought', { version }), <bdi>{said(failed.why!)}</bdi>];
    act = <Button label={t(failed ? 'state.tryAgain' : 'settings.newer.update')} onPress={stay(() => ask(z.unknown(), '/api/update', { method: 'POST', body: { to: 'newer' } }))} />;
  } else {
    act = <Button label={t('settings.newer.look')} onPress={() => { hear(); go({ view: 'settings', page: 'server' }); }} />;
  }
  const page = newer?.version === version && newer.page;
  return (
    <div className="update-card">
      <Card
        ref={card} isOver label={t('settings.newer.name')} name={name} note={note} aside={<Button icon={X} hint={t('frame.close')} onPress={hear} />}
        foot={(page || act) && <>{page && <a href={page} target="_blank" rel="noreferrer">{t('settings.newer.page')}</a>}{act}</>}
      >
        {next?.step === 'fetching' && <div className="comes"><ShareBar value={next.share} aria-hidden />{t('settings.newer.comes', { share: share(next.share) })}</div>}
      </Card>
    </div>
  );
}
