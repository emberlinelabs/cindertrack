import { useState } from 'react';
import { Home, homeIds, type HomeId } from '../start/homes/homes.tsx';
import type { Living } from '../start/homes/living.ts';
import { t } from '../words/words.ts';
import { Part } from './pieces.tsx';

/** Two are at work. */
const madeUp: Living[] = [{ id: 'made-up-a', asks: false }, { id: 'made-up-b', asks: false }];

/** The page itself, laid out in full and shown small. It moves while somebody points at it or has chosen it. */
const SmallHome = ({ of, isLive }: { of: HomeId; isLive: boolean }) => (
  <div className="small-home" aria-hidden="true">
    <Home of={of} living={madeUp} isAwake={isLive}>
      <div className="home-page">
        <div className="home-hello"><h1><i /></h1></div>
        <div className="home-box"><div className="composer" /></div>
        {of === 'workbench' && <div className="small-bench"><i /><i /><i /><i /></div>}
      </div>
    </Home>
  </div>
);

export function StartScenes({ kept, onKeep }: { kept: HomeId; onKeep: (home: HomeId) => Promise<void> }) {
  const [pointed, setPointed] = useState<HomeId | null>(null);
  const shown = pointed ?? kept;
  return (
    <Part name={t('settings.look.startScene')} note={t(`settings.startScenes.${shown}.note`)}>
      <div className="small-pictures four" role="radiogroup" aria-label={t('settings.look.startScene')} onPointerLeave={() => setPointed(null)}>
        {homeIds.map((id) => (
          <label key={id} onPointerEnter={(event) => { if (event.pointerType === 'mouse') setPointed(id); }}>
            <input type="radio" name="start-scene" checked={kept === id} aria-description={t(`settings.startScenes.${id}.note`)} onChange={() => void onKeep(id)} />
            <SmallHome of={id} isLive={shown === id} />
            <span>{t(`settings.startScenes.${id}.name`)}</span>
          </label>
        ))}
      </div>
    </Part>
  );
}
