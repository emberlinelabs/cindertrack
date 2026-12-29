import { useCallback, useEffect, useState } from 'react';
import { desktop, type AppUpdate as Now, type Desktop } from '../frame/desktop.ts';
import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { Switch } from '../parts/switch.tsx';
import { share, t } from '../words/words.ts';
import { Line } from './pieces.tsx';

const looksEvery = 1000;
export type AppWish = Parameters<NonNullable<Desktop['update']>>[0];
type Ask = (wish?: AppWish) => Promise<void>;

/** The desktop app brings its own newer version. Null in a browser, and in an app that cannot. */
export function useAppUpdate(): { now: Now; ask: Ask } | null {
  const [now, setNow] = useState<Now | null>(null);
  // Asked without a wish it refuses only the page of a CinderTrack elsewhere, whose version is not ours.
  const ask = useCallback<Ask>(async (wish) => {
    const its = desktop?.update?.(wish);
    setNow((await (wish ? its : its?.catch(() => null))) ?? null);
  }, []);
  useEffect(() => {
    if (!desktop?.update) return;
    void ask();
    const timer = setInterval(() => void ask(), looksEvery);
    return () => clearInterval(timer);
  }, [ask]);
  return now && { now, ask };
}

/** `page`: what is new in it. */
export function NewerApp({ now: { next, endsWork }, ask, page }: { now: Now; ask: Ask; page: string | null }) {
  if (!next) return null;
  const { version, step, why } = next;
  return (
    <>
      {step === 'failed' && <Notice level="trouble" name={t('settings.newer.notBrought', { version })}><bdi>{why}</bdi></Notice>}
      <Line
        name={t('settings.newer.app', { version })}
        note={step === 'fetching' ? t('settings.newer.comes', { share: share(next.share) }) : step === 'ready' && t(endsWork ? 'settings.newer.agentsEnd' : 'settings.newer.agentsGoOn')}
      >
        {page && <a className="leaf-link" href={page} target="_blank" rel="noreferrer">{t('settings.newer.page')}</a>}
        {step === 'failed' && <Button label={t('state.tryAgain')} onPress={() => ask('fetch')} />}
        {(step === 'waits' || step === 'ready') && <Button kind="main" label={t(step === 'waits' ? 'file.download' : 'settings.newer.restart')} onPress={() => ask(step === 'waits' ? 'fetch' : 'restart')} />}
      </Line>
    </>
  );
}

export const AppByItself = ({ now, ask }: { now: Now; ask: Ask }) => (
  <div className="leaf-switch"><Switch label={t('settings.newer.byItself')} hint={t('settings.newer.byItselfNote')} on={now.byItself} onChange={(on) => void ask(on ? 'by-itself' : 'by-hand')} /></div>
);
