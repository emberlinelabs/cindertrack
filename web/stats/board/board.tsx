import type { Stats } from '../../../protocol/stats.ts';
import { useKept } from '../../frame/kept.ts';
import { Own } from '../../frame/own.tsx';
import { Fold } from '../../parts/fold.tsx';
import { number, t } from '../../words/words.ts';
import { daysOf, type Period, type Wish } from '../periods.ts';
import { ActivityPart } from './activity.tsx';
import { ByWhat, type Query } from './by-what.tsx';
import { Figures, type Figure } from './figures.tsx';
import { changeOf, comparedWith, textOf, valueOf } from './measures.ts';
import { OverTime } from './over-time.tsx';
import './board.css';

/**
 * What was used in some days, by everything or by one project: the figures beside the days before, their course, what used it, and the days on which agents worked.
 * `onDay`: opens one of them.
 */
export function Board({ stats, unit, period, query, now, onDay, typed, onType, chatId }: { /** Beside a chat: what is chosen there holds for that chat alone. */ chatId?: string; stats: Stats; unit: Wish['unit']; period: Period; query: Query; now: number; onDay?: (day: string) => void; typed: string; onType: (typed: string) => void }) {
  const sums = new Map(stats.days.map((sum) => [sum.day, sum]));
  // Days before the first on which anything was used say nothing.
  const first = stats.days[0]!.day;
  const days = daysOf({ from: period.from < first ? first : period.from, to: period.to }, now).map((day) => ({ day, sum: sums.get(day) ?? null }));
  const { total, before, chatCount } = stats;
  // A day that has only begun is no match for a whole one.
  const isFair = before !== null && !(before.days === 1 && period.from === days.at(-1)!.day && unit === 'day');
  const compared = (value: number | null, was: number | null | undefined, known: string | null): Pick<Figure, 'under' | 'way'> => {
    const change = isFair ? changeOf(value, was) : null;
    return { under: comparedWith(change, before?.days ?? 0) ?? known, way: change?.startsWith('+') ? 'up' : change?.startsWith('−') ? 'down' : undefined };
  };
  const courseOf = (measure: 'time' | 'price' | 'tokens') => days.map(({ sum }) => (sum ? valueOf(measure, sum) : 0));
  const figure = (of: 'time' | 'price' | 'tokens', known: string | null): Figure => ({ of, name: t(`stats.figures.${of}`), value: textOf(of, valueOf(of, total)), ...compared(valueOf(of, total), before && valueOf(of, before), known), course: courseOf(of) });
  const figures: Figure[] = [
    { of: 'chats', name: t('stats.chats'), value: number(chatCount), ...compared(chatCount, before?.chatCount, t('stats.acrossTurns', { count: total.turns })), course: days.map(({ sum }) => sum?.turns ?? 0) },
    figure('time', null), figure('price', t(total.price === null ? 'stats.noPriceShort' : 'stats.listPrice')), figure('tokens', total.output > 0 ? t('stats.output', { tokens: textOf('tokens', total.output) }) : null),
  ];
  return (
    <div className="board">
      <Figures figures={figures} />
      {days.length > 1 && <OverTime chatId={chatId} days={days} total={total} onDay={onDay} />}
      <Own is="FigurePanes" stats={stats} days={days} query={query} now={now} />
      <div className="board-parts">
        <ByWhat chatId={chatId} stats={stats} query={query} stamp={now} typed={typed} onType={onType} />
        <ActivityPart project={query.project ?? null} now={now} stats={stats} onDay={onDay} />
      </div>
      <HowCounted />
    </div>
  );
}

/** What of these numbers was counted, and what is only reckoned. */
export function HowCounted() {
  const [isOpen, setOpen] = useKept('stats how', false);
  return <div className="how-counted"><Fold name={t('stats.how')} open={isOpen} onOpen={setOpen}><p>{t('stats.howText')}</p></Fold></div>;
}
