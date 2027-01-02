import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { number } from '../words/words.ts';
import { Card } from './card.tsx';
import { ShareBar } from './share-bar.tsx';
import './progress-tracker.css';

/** `end`: what is said of it at its end. `said`: how it stands, for whoever does not see its sign. */
interface Step { text: string; state: 'open' | 'doing' | 'done' | 'dropped'; end?: ReactNode; said?: string | undefined }

/** Steps one under the other, each with how it stands. */
export const StepList = ({ steps }: { steps: Step[] }) => (
  <ol className="step-list">
    {steps.map(({ text, state, end, said }, index) => (
      <li key={index} data-state={state}>
        {state === 'done' ? <Check aria-hidden="true" /> : <i aria-hidden="true" />}
        <span dir="auto">{text}</span>
        {end ? <small>{end}</small> : said && <span className="sr-only">{said}</span>}
      </li>
    ))}
  </ol>
);

/** The same as a thing of its own, with how many of them are done. */
export function ProgressTracker({ name, steps }: { name: string; steps: Step[] }) {
  const kept = steps.filter(({ state }) => state !== 'dropped');
  const done = kept.filter(({ state }) => state === 'done').length;
  return (
    <Card name={name} aside={<span>{number(done)}/{number(kept.length)}</span>}>
      <ShareBar value={kept.length === 0 ? 0 : done / kept.length} aria-hidden />
      <StepList steps={steps} />
    </Card>
  );
}
