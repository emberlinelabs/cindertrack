import type { Item } from '../../protocol/items.ts';
import { isOver, type Figure } from '../drawn/figures.ts';
import { useChat } from '../live/use-store.ts';
import { Mark, type MarkState } from '../parts/mark.tsx';
import { number, t } from '../words/words.ts';
import './task-grid.css';

export interface TaskGridProps { chatId: string; rows: Item[]; figures: Figure[] }

/** In this order, those that are over first: the squares fill up from the beginning. */
const order = ['done', 'failed', 'stopped', 'working', 'asks', 'waits', 'queued'] as const satisfies Figure['is'][];
const marks: Record<Figure['is'], MarkState> = { done: 'passed', failed: 'failed', stopped: 'unchecked', working: 'working', asks: 'queued', waits: 'asks', queued: 'queued' };
const words = { done: 'schedule.how.done', failed: 'drawn.words.failed', stopped: 'drawn.words.stopped', working: 'drawn.words.any', asks: 'crew.asksParent', waits: 'list.waits', queued: 'drawn.words.queued' } as const;
/** The lines of fewer say it as well. */
const least = 4;

/** Each subagent of the turn as a square, those that came home too: how far all of it is, at one look. */
export function TaskGrid({ chatId, rows, figures }: TaskGridProps) {
  const background = useChat(chatId)?.background ?? [];
  const began = rows.findLast(({ kind }) => kind === 'turn')?.at ?? 0;
  const states = figures.filter((one) => !isOver(one) || (one.since ?? 0) >= began).map(({ is }) => is);
  // Those of the agent's own stand in its talk. One that still runs in the background is among the figures.
  for (const row of rows) {
    if (row.kind !== 'act' || row.parent !== null || row.at < began || row.body.act.kind !== 'helper' || background.some(({ itemId }) => itemId === row.itemId)) continue;
    states.push(({ running: 'working', ok: 'done', failed: 'failed', refused: 'stopped', lost: 'stopped' } as const)[row.body.state]);
  }
  if (states.length < least) return null;
  const all = order.map((is) => ({ is, count: states.filter((one) => one === is).length })).filter(({ count }) => count > 0);
  return (
    <div className="task-grid">
      <div aria-hidden="true">{all.flatMap(({ is, count }) => Array.from({ length: count }, (_, at) => <i key={`${is} ${at}`} data-is={is}><Mark state={marks[is]} /></i>))}</div>
      <ul>{all.map(({ is, count }) => <li key={is}>{t(words[is])} <b>{number(count)}</b></li>)}</ul>
    </div>
  );
}
