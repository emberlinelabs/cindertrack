import { ChevronRight } from 'lucide-react';
import type { Goal } from '../../protocol/goals.ts';
import { Counts } from '../parts/counts.tsx';
import { Mark } from '../parts/mark.tsx';
import { t } from '../words/words.ts';
import { Difference } from './changes.tsx';

const cannot = { 'no-copy': 'goal.holds.noCopy', 'not-in-a-copy': 'goal.holds.elsewhere', 'too-slow': 'goal.holds.slow' } as const;

/** Why it is not known, for what stands under "Not checked"; null: it is, or there is nothing to know. */
export const unheld = ({ holds }: Goal): string | null => (holds?.state === 'cannot' && holds.why && holds.why !== 'only-tests' ? t(cannot[holds.why]) : null);

/** Beside the proof by tests: whether they would notice the change. */
export function HoldsLine({ holds }: { holds: Goal['holds'] }) {
  if (!holds || holds.state === 'cannot') return null;
  const { state, whole, pieces } = holds;
  const isTrying = state === 'running';
  const done = pieces.filter(({ held }) => held !== null).length;
  return (
    <>
      {whole && (
        <li><div className="goal-proof">
          <Mark state={whole === 'held' ? 'passed' : 'unchecked'} label={t(whole === 'held' ? 'goal.isProven' : 'goal.notChecked')} />
          <span className="goal-proof-name">{t(whole === 'held' ? 'goal.holds.held' : 'goal.holds.notHeld')}</span>
        </div></li>
      )}
      {isTrying && (
        <li><div className="goal-proof" role="status">
          <Mark state="queued" label="" /><span className="goal-proof-name">{pieces.length > 0 ? t('goal.holds.tryingOf', { done, all: pieces.length }) : t('goal.holds.trying')}</span>
        </div></li>
      )}
    </>
  );
}

/** The pieces no test would miss: what a person has to read first. */
export function Loose({ goal: { id, holds, changedAt } }: { goal: Goal }) {
  const loose = holds?.pieces.filter(({ held }) => held === false) ?? [];
  if (loose.length === 0) return null;
  return (
    <section className="goal-proofs">
      <h3>{t('goal.holds.look')}</h3>
      <p>{t('goal.holds.loose', { count: loose.length, all: holds!.pieces.length })}</p>
      <ul>
        {loose.map(({ path, from, to, added, removed }) => (
          <li key={`${path}:${from}`}>
            <details>
              <summary className="goal-proof">
                <Mark state="unchecked" label={t('goal.notChecked')} />
                <span className="goal-proof-name"><bdi title={path}>{path.slice(path.lastIndexOf('/') + 1)}</bdi> <small>{t('goal.holds.lines', { from, to: Math.max(from, to) })}</small> <Counts added={added} removed={removed} /></span>
                <ChevronRight className="small" />
              </summary>
              <Difference goalId={id} path={path} stamp={`${changedAt}`} within={[from, Math.max(from, to)]} />
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}
