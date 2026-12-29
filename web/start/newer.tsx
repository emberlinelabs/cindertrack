import { useEffect, useReducer, useState } from 'react';
import { z } from 'zod';
import { NewerAgentsSchema, RestartSchema, type Restart } from '../../protocol/more-settings.ts';
import { useDevice } from '../frame/device.ts';
import { go, usePlace } from '../frame/place.ts';
import { useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { useGuest } from '../live/guest.ts';
import { lostFile } from '../live/until-there.ts';
import { renewApp } from '../rings/rings.ts';
import { useLineState } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { t } from '../words/words.ts';

/** The scripts a page begins with. One of them may be the same in both. */
const scriptsOf = (addresses: string[]) => addresses.flatMap((address) => /\/assets\/[\w.-]+\.js/.exec(address)?.[0] ?? []).join(' ');

let isTouched = false;
for (const sign of ['pointerdown', 'keydown']) addEventListener(sign, () => (isTouched = true), { once: true, capture: true });
const isUntouched = () => !isTouched && performance.now() < 15_000;
function wasTried(scripts: string): boolean {
  try {
    if (sessionStorage.getItem('cindertrack.renewed') === scripts) return true;
    sessionStorage.setItem('cindertrack.renewed', scripts);
    return false;
  } catch {
    // Then nobody could tell whether it goes in a circle.
    return true;
  }
}

/** After every new line, and when a file did not come: whether the core hands out another page than this one. Built files are named after what is in them. */
export function useNewer(): boolean {
  const { is } = useLineState();
  const [isNewer, setNewer] = useState(false);
  const [lost, count] = useReducer((times: number) => times + 1, 0);
  useEffect(() => {
    addEventListener(lostFile, count);
    return () => removeEventListener(lostFile, count);
  }, []);
  useEffect(() => {
    const mine = scriptsOf([...document.scripts].map(({ src }) => src));
    if (is !== 'on' || !mine) return;
    let isMeant = true;
    fetch('/', { cache: 'no-store' }).then((answer) => answer.text()).then((page) => {
      const theirs = scriptsOf([...page.matchAll(/<script\b[^>]*\ssrc="([^"]+)"/g)].map(([, src]) => src!));
      if (!isMeant || !theirs || theirs === mine) return void (isMeant && theirs && setNewer(false));
      void renewApp().then((isHere) => {
        // A page that was only just opened, from what this device had, becomes the new one before anybody has touched it. Once: it may stay the old one.
        if (isHere && isUntouched() && !wasTried(theirs)) return location.reload();
        if (isMeant) setNewer(true);
      });
    }, () => {});
    return () => void (isMeant = false);
  }, [is, lost]);
  return isNewer;
}

const where = '/api/restart';
/** Here and not beside the page of the settings that shows it too: that would come along with the first page. */
export const useRestart = (isAsked = true) => useAnswer(RestartSchema, isAsked ? where : null);

/** CinderTrack was updated beneath the core that runs. It cannot be put away: until the core starts again no agent and no terminal does. */
function StartAgain({ can }: { can: boolean }) {
  const [why, setWhy] = useState<string | null>(null);
  const start = () => ask(z.unknown(), where, { method: 'POST' }).then(() => setWhy(null), (error: Error) => setWhy(error.message));
  return (
    <div className="newer-page">
      <Notice level="trouble" answers={can && <Button label={t('frame.startAgain')} onPress={start} />}>{why ?? t('frame.updated')}</Notice>
    </div>
  );
}

/** Of a version that had taken over and was sent back. */
export const notHeld = ({ version, isBare }: Pick<NonNullable<Restart['failed']>, 'version' | 'isBare'>): string => t(isBare ? 'settings.newer.notHeldBare' : 'settings.newer.notHeld', { version });

const week = 7 * 24 * 60 * 60_000;
/** Agents with a version of which this device has not heard, or null. At most once a week: some bring a new one every other day. */
function useNewerAgents(isAsked: boolean): { count: number; hear(): void } | null {
  const { value } = useAnswer(NewerAgentsSchema, isAsked ? '/api/agents/newer' : null);
  const [heard, setHeard] = useDevice<{ at: number; all: string[] }>('newer-agents', { at: 0, all: [] });
  const all = (value?.agents ?? []).map(({ id, version }) => `${id} ${version}`);
  if (all.every((one) => heard.all.includes(one)) || Math.abs(Date.now() - heard.at) < week) return null;
  return { count: all.length, hear: () => setHeard({ at: Date.now(), all }) };
}

/** Never by itself: somebody may be writing. */
export function NewerPage() {
  const isNewer = useNewer();
  const guest = useGuest();
  const { value: core } = useRestart(!guest);
  const agents = useNewerAgents(!guest);
  const [isHidden, setHidden] = useState(false);
  const place = usePlace();
  /** The version of which this device has heard. */
  const [heard, setHeard] = useDevice<string | null>('newer', null);
  const [seen, setSeen] = useDevice<number>('not-held', 0);
  if (core?.needed) return <StartAgain can={core.can} />;
  const failed = core?.failed;
  const isThere = place.view === 'settings' && place.page === 'server';
  // What went wrong before it took over is said where it was pressed, and there this too.
  if (failed && failed.why === null && failed.at > seen && !isThere) {
    return (
      <div className="newer-page">
        <Notice level="trouble" onClose={() => setSeen(failed.at)} answers={<Button kind="bare" label={t('settings.newer.look')} onPress={() => { setSeen(failed.at); go({ view: 'settings', page: 'server' }); }} />}>{notHeld(failed)}</Notice>
      </div>
    );
  }
  const out = core?.newer;
  if ((!isNewer || isHidden) && out && out.version !== heard) {
    return (
      <div className="newer-page">
        <Notice level="info" onClose={() => setHeard(out.version)} answers={<Button kind="bare" label={t('settings.newer.look')} onPress={() => { setHeard(out.version); go({ view: 'settings', page: 'server' }); }} />}>{t('settings.newer.out', { version: out.version })}</Notice>
      </div>
    );
  }
  if ((!isNewer || isHidden) && agents) {
    return (
      <div className="newer-page">
        <Notice level="info" onClose={agents.hear} answers={<Button kind="bare" label={t('settings.newer.look')} onPress={() => { agents.hear(); go({ view: 'settings', page: 'server' }); }} />}>{t('settings.versions.out', { count: agents.count })}</Notice>
      </div>
    );
  }
  if (!isNewer || isHidden) return null;
  return (
    <div className="newer-page">
      <Notice level="info" onClose={() => setHidden(true)} answers={<Button kind="bare" label={t('frame.reload')} onPress={() => location.reload()} />}>{t('frame.newer')}</Notice>
    </div>
  );
}
