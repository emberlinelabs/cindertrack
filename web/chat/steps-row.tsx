import { Check, ListChecks } from 'lucide-react';
import { memo } from 'react';
import type { ItemOf } from '../../protocol/items.ts';
import { t } from '../words/words.ts';
import { ActLine } from './act-row.tsx';
import type { Entry } from './entries.ts';
import { planAsItWent } from './steps.ts';
import './steps-row.css';

/** The list of steps of a turn: one, in its first place, as it is now, with what came to it and what was dropped on the way. */
export const Steps = memo(function Steps({ entry, isOpen, onOpen }: { entry: Extract<Entry, { kind: 'row' }>; isOpen: boolean; onOpen(): void }) {
  const item = entry.item as ItemOf<'act'>;
  const steps = planAsItWent(entry.turn.items, item);
  const kept = steps.filter(({ was }) => was !== 'dropped');
  const now = kept.find(({ state }) => state === 'doing');
  return (
    <div className="steps-row">
      <ActLine icon={<ListChecks aria-hidden />} isOpen={isOpen} onOpen={onOpen} end={t('act.steps', { done: kept.filter(({ state }) => state === 'done').length, count: kept.length })}>
        {t('act.plan')}{!isOpen && now && <span className="gist"> <bdi>{now.text}</bdi></span>}
      </ActLine>
      {isOpen && (
        <ol>
          {steps.map(({ text, state, was }, index) => (
            <li key={index} data-state={was === 'dropped' ? 'dropped' : state}>
              {state === 'done' && was !== 'dropped' ? <Check aria-hidden /> : <i aria-hidden />}
              <span dir="auto">{text}</span>
              {was ? <small>{t(was === 'new' ? 'act.newStep' : 'act.droppedStep')}</small> : <span className="sr-only">{t(`act.stepState.${state}`)}</span>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
});
