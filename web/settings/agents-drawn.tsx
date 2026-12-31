import { useMemo, useRef, useState } from 'react';
import { AgentsDrawnSchema } from '../../protocol/services.ts';
import { Picture, widthOf, type DrawingId } from '../drawn/drawn.tsx';
import type { Figure } from '../drawn/figures.ts';
import { useClock } from '../list/clock.ts';
import { logos } from '../parts/logos/index.ts';
import { t } from '../words/words.ts';
import { Part } from './pieces.tsx';

const madeUp = Object.keys(logos).slice(0, 3);
const acts = [{ kind: 'read', text: 'ring.tsx' }, { kind: 'run', text: 'npm test' }, { kind: 'change', text: 'ring.css' }, { kind: 'search', text: 'ember' }] as const;
const high = 210;

/** Three made-up subagents. They do something for a minute after somebody pointed at the picture, or came to the one that is chosen. */
function Small({ of, isLive }: { of: Exclude<DrawingId, 'none'>; isLive: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const since = useMemo(() => Date.now(), [isLive]), last = useRef(0);
  const beat = useClock((now) => (isLive ? Math.min(30, Math.max(0, Math.floor((now - since) / 2000))) : last.current));
  last.current = beat;
  const figures = useMemo(() => madeUp.map((agent, at): Figure => ({ key: agent, of: null, agent, is: 'working', doing: acts[(beat + at * 3) % acts.length]!, writes: false, since: null })), [beat]);
  const wide = widthOf(of, false, 1000);
  // The board has a sign over its rows.
  const top = of === 'board' ? 34 : 0, step = (high - top) / madeUp.length;
  const measure = (host: HTMLElement) => {
    Object.assign(host.style, { width: `${wide}px`, height: `${high}px` });
    return { heights: new Map(madeUp.map((agent, at) => [agent, top + (at + 0.5) * step])), room: { wide, high, step, top, middle: top + (high - top) / 2, isSmall: false, isTray: false } };
  };
  return (
    <div className="small-home small-crew" aria-hidden="true" ref={box}>
      <div><Picture id={of} leader={{ agent: madeUp[0]!, name: t('settings.agentsDrawn.name') }} figures={figures} measure={measure} beside={box} /></div>
    </div>
  );
}

export function AgentsDrawn({ kept, onKeep }: { kept: DrawingId; onKeep: (id: DrawingId) => Promise<unknown> }) {
  const [pointed, setPointed] = useState<DrawingId | null>(null);
  const shown = pointed ?? kept;
  return (
    <Part name={t('settings.agentsDrawn.name')} note={t(`settings.agentsDrawn.${shown}.note`)}>
      <div className="small-pictures four" role="radiogroup" aria-label={t('settings.agentsDrawn.name')} onPointerLeave={() => setPointed(null)}>
        {AgentsDrawnSchema.options.map((id) => (
          <label key={id} onPointerEnter={(event) => { if (event.pointerType === 'mouse') setPointed(id); }}>
            <input type="radio" name="agents-drawn" checked={kept === id} aria-description={t(`settings.agentsDrawn.${id}.note`)} onChange={() => void onKeep(id)} />
            {id === 'none' ? <div className="small-home" aria-hidden="true" /> : <Small of={id} isLive={shown === id} />}
            <span>{t(`settings.agentsDrawn.${id}.name`)}</span>
          </label>
        ))}
      </div>
    </Part>
  );
}
