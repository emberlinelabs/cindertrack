import { act as inReact, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test } from 'vitest';
import type { ChatStats as Said, Sum } from '../../../protocol/stats.ts';
import { keep } from '../../frame/kept.ts';
import { world } from '../../goals/tests/world.tsx';
import { chatLine, FakeSocket } from '../../live/tests/help.ts';
import { ChatStats } from '../board/chat-stats.tsx';
import { cellsOf, streakOf } from '../board/days.ts';
import { changeOf, curveOf, topOf } from '../board/measures.ts';
import { OverTime } from '../board/over-time.tsx';

const page = world();
beforeEach(() => { keep('stats of c', undefined); keep('stats over time ', undefined); });
const [minute, hour] = [60_000, 3_600_000];
const sum = (more: Partial<Sum> = {}): Sum => ({ turns: 1, time: hour, input: 1000, cacheRead: 0, cacheWritten: 0, output: 100, share: 0.01, price: 2, unpriced: 0, byKey: null, warm: 0, cold: 0, lost: { tokens: 0, share: null, price: null }, ...more });

test('a curve never rises over or falls under what stands beside it', () => {
  const values = [0, 0, 8, 8, 0, 1, 10, 0];
  const heights = [...curveOf(values, 10).matchAll(/(-?[\d.]+) (-?[\d.]+)(?=[C ]|$)/g)].map(([, , y]) => Number(y));
  expect(Math.min(...heights)).toBeGreaterThanOrEqual(0);
  expect(Math.max(...heights)).toBeLessThanOrEqual(100);
  expect(curveOf([3], 6)).toBe('M0 50H100');
});

test('an axis ends at a round number, in hours where it is time', () => {
  expect([topOf('tokens', 1_340_000), topOf('price', 0.7), topOf('time', 47 * minute), topOf('time', 7 * hour), topOf('time', 60 * hour), topOf('tokens', 0)].map((value) => Number(value.toPrecision(4)))).toEqual([2_000_000, 0.8, hour, 8 * hour, 96 * hour, 1]);
});

test('a change is told only where there is something to compare', () => {
  expect([changeOf(150, 100), changeOf(50, 100), changeOf(100, 100), changeOf(5, 0), changeOf(null, 4)]).toEqual([expect.stringMatching(/^\+/), expect.stringMatching(/^−/), expect.stringMatching(/^0/), null, null]);
});

test('days in a row: a day that has only begun breaks nothing, one that was missed does', () => {
  const of = (...worked: string[]) => cellsOf({ from: '2026-12-15', to: '2026-12-25', days: worked.map((day, at) => ({ day, time: (at + 1) * hour, turns: 1 })) });
  expect(streakOf(of('2026-12-16', '2026-12-17', '2026-12-18', '2026-12-23', '2026-12-24'))).toEqual({ now: 2, longest: 3 });
  expect(streakOf(of('2026-12-24', '2026-12-25'))).toEqual({ now: 2, longest: 2 });
  expect(streakOf(of('2026-12-22'))).toEqual({ now: 0, longest: 1 });
  const cells = of('2026-12-15', '2026-12-25');
  expect(cells).toHaveLength(11);
  expect([cells[0], cells.at(-1)]).toEqual([{ day: '2026-12-15', time: hour, level: 2, row: 1, column: 0 }, { day: '2026-12-25', time: 2 * hour, level: 4, row: 4, column: 1 }]);
});

test('the course over time says what stood where one points or steps, and opens that day', async () => {
  const opened: string[] = [];
  const days = ['2026-12-21', '2026-12-22', '2026-12-23'].map((day, at) => ({ day, sum: at === 1 ? null : { day, ...sum({ time: (at + 1) * hour, price: at + 1 }) } }));
  render(<OverTime days={days} total={sum({ time: 4 * hour, price: 4 })} onDay={(day) => opened.push(day)} />);
  const plot = screen.getByRole('slider', { name: 'Agent time by day' });
  plot.getBoundingClientRect = () => ({ left: 0, width: 200 }) as DOMRect;
  fireEvent.pointerMove(plot, { clientX: 4 });
  expect(plot.getAttribute('aria-valuetext')).toMatch(/21.*1.hr/);
  plot.focus();
  await userEvent.keyboard('{End}{Enter}');
  expect(plot.getAttribute('aria-valuetext')).toMatch(/23.*3.hr/);
  expect(opened).toEqual(['2026-12-23']);
  // From right to left only the two that point aside turn round.
  document.dir = 'rtl';
  await userEvent.keyboard('{ArrowDown}');
  expect(plot.getAttribute('aria-valuenow')).toBe('1');
  await userEvent.keyboard('{ArrowUp}{ArrowRight}');
  expect(plot.getAttribute('aria-valuenow')).toBe('1');
  document.dir = '';
  await userEvent.click(screen.getByRole('radio', { name: 'Cost' }));
  expect(screen.getByRole('heading', { name: /Cost by day.*4/ })).toBeTruthy();
});

test('the tab of a chat: its sums with its helpers, each turn in a line that leads to it, and the way to the whole project', async () => {
  const turn = (id: string, more: Partial<Said['turns'][number]>): Said['turns'][number] => ({ id, chatId: 'c', helper: null, asked: `ask ${id}`, at: Date.now() - hour, how: 'done', adapter: 'claude', model: null, effort: 'high', time: hour, output: 100, tokens: 1100, share: 0.01, price: 2, byKey: false, ...more });
  const said: Said = {
    chatId: 'c', projectId: 'p', title: 'C', adapter: 'claude', model: null, at: Date.now() - 2 * hour, total: sum({ turns: 3, time: 3 * hour, share: 0.03, price: 6 }), own: sum({ turns: 2, share: 0.02 }), helpers: sum({ share: 0.01 }), takenBack: { turns: 1, tokens: 70 }, context: null, folds: [],
    turns: [turn('t1', { time: 2 * hour }), turn('t2', { asked: 'Something an older CinderTrack said', byApp: true }), turn('h1', { chatId: 'h', helper: 'odd-days', time: 5 * minute })],
  };
  page.core([], { '/api/chats/c/stats': said, '/api/plan': { agents: [] } });
  render(<ChatStats chatId="c" />);
  inReact(() => void FakeSocket.last.opens().says({ type: 'lists', whole: true, projects: [{ id: 'p', name: 'harbour', path: '/p', missing: false }], chats: [chatLine('c', { title: 'Timetable' })], goals: [], gone: [] }));
  expect(await screen.findByText('3% of a week’s plan')).toBeTruthy();
  expect(screen.getByText('Its own turns 2%, subagents 1%')).toBeTruthy();
  const table = within(screen.getByRole('table', { name: 'Turns' }));
  expect(table.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')])).toEqual([['odd-days', '/chat/h?at=h1'], ['Went on by itself', '/chat/c?at=t2'], ['ask t1', '/chat/c?at=t1']]);
  await userEvent.click(table.getByRole('button', { name: 'Agent time' }));
  expect(table.getAllByRole('link')[0]!.textContent).toBe('ask t1');
  expect(screen.getByText('1 turn that was taken back counts too: 70 tokens')).toBeTruthy();
  await userEvent.click(screen.getByRole('radio', { name: 'This project' }));
  expect(screen.getByRole('heading', { name: 'harbour' })).toBeTruthy();
});
