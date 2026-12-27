import type { RoundRun, Schedule } from '../../protocol/rounds.ts';
import type { MarkState } from '../parts/mark.tsx';
import { facts, short, t } from '../words/words.ts';
import { partOf } from '../stats/numbers.ts';

/** `asks`: a person has to do something before it goes on. */
export type Group = 'asks' | 'on' | 'off';
export function groupOf({ proposal, paused, running, last, isOn }: Schedule): Group {
  if (proposal || running?.isAsking || paused?.why === 'no-change' || paused?.why === 'failed' || last?.how === 'waits' || last?.how === 'asks') return 'asks';
  return isOn || running ? 'on' : 'off';
}

const marks: Partial<Record<NonNullable<RoundRun['how']>, MarkState>> = { done: 'done', quiet: 'done', waits: 'asks', capped: 'asks', failed: 'failed', missed: 'failed', limit: 'failed', 'no-hub': 'failed' };
export const markOf = ({ state, how, isAsking }: RoundRun): MarkState => (isAsking ? 'asks' : state === 'due' ? 'queued' : how === null ? 'working' : (marks[how] ?? 'unchecked'));

export function wordsOf({ state, how, isAsking }: RoundRun): string {
  if (isAsking) return t('schedule.asking');
  if (how !== null) return t(`schedule.how.${how}`);
  return t(state === 'due' ? 'schedule.due' : state === 'checking' ? 'schedule.checking' : 'schedule.running');
}

/** What it means and what to do now, for a run that did not go as it should. */
export function nowOf(how: RoundRun['how'], isOn: boolean): string | null {
  switch (how) {
    case 'missed': case 'asks': case 'capped': case 'no-hub': return t(`schedule.now.${how}`);
    case 'busy': case 'limit': return isOn ? t(`schedule.now.${how}`) : null;
    case 'failed': return isOn ? t('schedule.now.failedOn') : null;
    default: return null;
  }
}

/** The share of the plan, or tokens where there is no plan to reckon with; nothing where nothing was used. */
export const usedText = ({ share, tokens }: Schedule['used']): string | null =>
  facts(share !== null && share > 0 && partOf(share), tokens > 0 && `${short(tokens)} ${t('stats.token')}`) || null;

/** Runs that had nothing to say, one after the other, stand as one. */
export function foldQuiet(runs: RoundRun[]): (RoundRun | RoundRun[])[] {
  const out: (RoundRun | RoundRun[])[] = [];
  for (const run of runs) {
    const last = out.at(-1);
    if (run.how !== 'quiet' && run.how !== 'no-need') out.push(run);
    else if (Array.isArray(last)) last.push(run);
    else out.push([run]);
  }
  return out.map((one) => (Array.isArray(one) && one.length === 1 ? one[0]! : one));
}
