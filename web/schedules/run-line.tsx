import { useState } from 'react';
import type { RoundRun } from '../../protocol/rounds.ts';
import { useClock } from '../list/clock.ts';
import { Mark } from '../parts/mark.tsx';
import { Pane } from '../parts/pane.tsx';
import { duration, facts, number, t } from '../words/words.ts';
import { markOf, usedText, wordsOf } from './outcome.ts';
import { momentWords } from './when.ts';
import './run-line.css';

export interface RunLineProps { /** The newest first. */ runs: RoundRun[] }

const most = 40;
const tookOf = ({ beganAt, endedAt }: RoundRun, now: number): number => (beganAt === null ? 0 : Math.max(0, (endedAt ?? now) - beganAt));

/** The last runs of a schedule side by side, each as tall as it took long, with its sign under it. The list below says the same in words. */
export function RunLine({ runs }: RunLineProps) {
  const now = useClock((at) => Math.floor(at / 10_000)) * 10_000;
  const [over, setOver] = useState<string | null>(null);
  const shown = runs.slice(0, most).reverse();
  const times = shown.map((run) => tookOf(run, now));
  const longest = Math.max(...times);
  if (shown.length < 3 || longest <= 0) return null;
  const one = shown.find(({ id }) => id === over);
  const tookWords = (time: number) => time > 0 && duration(Math.max(1000, time));
  return (
    <div className="run-line">
      <Pane
        name={t('schedule.eachTook')} note={number(shown.length)}
        end={one ? <span>{facts(momentWords(one.beganAt ?? one.dueAt, now), wordsOf(one), tookWords(tookOf(one, now)), usedText(one.used))}</span> : t('path.longest', { time: duration(Math.max(1000, longest)) })}
      >
        <div className="bars" aria-hidden="true" onPointerLeave={() => setOver(null)}>
          {shown.map((run, at) => (
            <span key={run.id} data-over={run.id === over || undefined} onPointerEnter={() => setOver(run.id)}>
              <i data-is={markOf(run)} style={{ blockSize: times[at]! > 0 ? `max(3px, ${(Math.sqrt(times[at]! / longest) * 100).toFixed(1)}%)` : 0 }} /><Mark state={markOf(run)} />
            </span>
          ))}
        </div>
        <p className="ends"><time>{momentWords(shown[0]!.beganAt ?? shown[0]!.dueAt, now)}</time><time>{momentWords(shown.at(-1)!.beganAt ?? shown.at(-1)!.dueAt, now)}</time></p>
      </Pane>
    </div>
  );
}
