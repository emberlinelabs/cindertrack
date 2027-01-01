import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { Switch } from '../parts/switch.tsx';
import type { OfApp } from '../start/app-update.ts';
import { share, t } from '../words/words.ts';
import { Line } from './pieces.tsx';

/** `page`: what is new in it. */
export function NewerApp({ now: { next, endsWork }, ask, page }: OfApp & { page: string | null }) {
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

export const AppByItself = ({ now, ask }: OfApp) => (
  <div className="leaf-switch"><Switch label={t('settings.newer.byItself')} hint={t('settings.newer.byItselfNote')} on={now.byItself} onChange={(on) => void ask(on ? 'by-itself' : 'by-hand')} /></div>
);
