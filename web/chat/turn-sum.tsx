import { Pane } from '../parts/pane.tsx';
import { facts, number, t, took } from '../words/words.ts';
import { spentIn } from './spent.ts';
import type { Turn } from './turns.ts';
import './turn-sum.css';

export interface TurnSumProps { turn: Turn; time: number }

/** Above the opened work of a turn: on what its time went, and how often which tool was used. Nothing for a short one, which says it all by itself. */
export function TurnSum({ turn, time }: TurnSumProps) {
  const { kinds, rest } = spentIn(turn, time);
  if (time < 10_000 || kinds.reduce((sum, { count }) => sum + count, 0) < 3) return null;
  const rows = [...kinds, ...(rest >= 1000 ? [{ kind: 'think' as const, count: 0, failed: 0, time: rest }] : [])].sort((a, b) => b.time - a.time);
  return (
    <div className="turn-sum">
      <Pane name={t('path.split')} note={took(time)}>
        <div className="strip" aria-hidden="true">{rows.filter((row) => row.time > 0).map((row) => <i key={row.kind} data-kind={row.kind} style={{ flexGrow: row.time }} />)}</div>
        <dl>
          {rows.map(({ kind, count, failed, time: its }) => (
            <div key={kind} data-kind={kind}>
              <dt>{t(kind === 'think' ? 'path.kinds.model' : `figures.kinds.${kind === 'other' ? 'unknown' : (kind as 'run')}`)}{count > 0 && <small>{facts(number(count), failed > 0 && `${t('flow.how.failed')} ${number(failed)}`)}</small>}</dt>
              <dd>{its >= 1000 && took(its)}</dd>
            </div>
          ))}
        </dl>
      </Pane>
    </div>
  );
}
