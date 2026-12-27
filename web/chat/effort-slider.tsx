import { RotateCcw } from 'lucide-react';
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

import type { AgentOptions } from '../../protocol/commands.ts';
import type { Agent } from '../../protocol/services.ts';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import { useEffortCosts } from './effort-costs.ts';
import { effortWord, modelOf, stopsOf } from './models.ts';
import './effort-slider.css';

/** What a name has beside it in its step at the least, both sides together. */
const leastRoom = 6;

const wordOf = (stop: string | null): string => (stop === null ? t('box.ownModel') : effortWord(stop));

/** How long the model thinks, from little to much, and what that usually takes. Only for a model with `stopsOf`. */
export function EffortSlider({ agent, options, beside, onChange }: { agent: Agent | undefined; options: AgentOptions; beside: string; onChange(part: Partial<AgentOptions>): unknown }): ReactNode {
  const model = modelOf(agent, options.model);
  const stops = stopsOf(agent, options.model);
  const costOf = useEffortCosts(agent, model, beside);
  const isOn = options.effort ?? model?.defaultEffort ?? null;
  /** Where the hand has it, until the chat says so too: the core's answer takes a moment, and the knob would jump back and forth. */
  const [held, setHeld] = useState<string | null | undefined>(undefined);
  const last = useRef(0);
  const field = useRef<HTMLInputElement>(null);
  const row = useRef<HTMLDivElement>(null);
  /** None where the effort of the chat is no step of this model: then only the word beside the rail can say it. */
  const names = stops.includes(isOn) ? stops.map(wordOf) : [];
  const shown = held === undefined ? isOn : held;
  const at = Math.max(0, stops.indexOf(shown));

  function choose(effort: string | null): void {
    const mine = ++last.current;
    setHeld(effort);
    void Promise.resolve(onChange({ effort, climbs: undefined })).finally(() => { if (last.current === mine) setHeld(undefined); });
  }
  // `onChange` of React hears every step on the way. Only where the knob is let go it is chosen, which the browser tells with its own `change`.
  const letGo = useEffectEvent(() => {
    const next = stops[Number(field.current!.value)]!;
    if (next !== isOn || options.climbs) choose(next);
    else setHeld(undefined);
  });
  useEffect(() => {
    const its = field.current!;
    const hear = () => letGo();
    its.addEventListener('change', hear);
    return () => its.removeEventListener('change', hear);
  }, []);
  // Some shapes write its name into each step. How long the names are, the language and the face decide: where one has no room, all are dots.
  // The row itself is not watched: its height follows from the answer.
  useLayoutEffect(() => {
    const its = row.current!;
    const words = [...its.querySelectorAll<HTMLElement>('.stops span')];
    const look = () => {
      const widest = Math.max(0, ...words.map((word) => word.offsetWidth));
      its.toggleAttribute('data-words', widest > 0 && (widest + leastRoom) * words.length <= its.clientWidth);
    };
    look();
    const watcher = new ResizeObserver(look);
    for (const word of words) watcher.observe(word);
    window.addEventListener('resize', look);
    return () => { watcher.disconnect(); window.removeEventListener('resize', look); };
  }, [names.join('\n')]);

  return (
    <>
      <div className="effort-slider" ref={row}>
        <span aria-hidden="true">{t('settings.agent.effort')}</span>
        <span className="rail" data-own={stops[0] === null || undefined} style={{ '--at': at / (stops.length - 1), '--steps': stops.length } as CSSProperties}>
          <span className="stops" aria-hidden="true">{stops.map((_, index) => <i key={index} data-in={index < at || undefined} data-on={index === at || undefined}>{names.length > 0 && <span>{names[index]}</span>}</i>)}</span>
          <input ref={field} type="range" min={0} max={stops.length - 1} step={1} value={at} aria-label={t('settings.agent.effort')} aria-valuetext={wordOf(shown)} onChange={(event) => setHeld(stops[Number(event.target.value)]!)} />
        </span>
        {/* All of them lie in one place, so that the rail stays as long as it is. */}
        <span className="at-level" aria-hidden="true">{[...new Set([...stops, shown])].map((stop) => <span key={String(stop)} data-on={stop === shown || undefined}>{wordOf(stop)}</span>)}</span>
        <Button kind="bare" icon={RotateCcw} hint={t('box.toDefault')} off={!options.climbs && (options.effort === null || options.effort === model?.defaultEffort)} onPress={() => choose(null)} />
      </div>
      {costOf && <small className="turn-takes" aria-live="polite">{costOf(shown)}</small>}
    </>
  );
}
