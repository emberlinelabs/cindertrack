import type { ReadSoFar as SoFar } from '../../protocol/outside.ts';
import { list, t } from '../words/words.ts';

/** That some chats from before are not in the search or the numbers yet, and how many will not be and why. Nothing once all of them are. */
export function ReadSoFar({ reading, of = 'search' }: { reading: SoFar | undefined; of?: 'search' | 'numbers' }) {
  if (!reading || reading.read === reading.all) return null;
  const { read, all, left, agents, waits } = reading;
  const isFound = of === 'search';
  const unread = left - agents.reduce((sum, { count }) => sum + count, 0);
  const lines = [
    read + left < all && [t(isFound ? 'outside.reading' : 'stats.older', { read, all: all - left }), waits && t('outside.waits')].filter(Boolean).join(' '),
    left > 0 && t(isFound ? 'outside.byName' : 'stats.olderLeft', { count: left }),
    agents.length > 0 && t('outside.untold', { agents: list(agents.map(({ label, count }) => `${label}\u00a0(${count})`)) }),
    unread > 0 && t('outside.unread', { count: unread }),
  ].filter((line) => line !== false);
  return lines.map((line) => <p key={line} className={isFound ? 'read-so-far' : 'stats-note'}>{line}</p>);
}
