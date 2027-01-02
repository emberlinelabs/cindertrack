import { act as inReact, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test } from 'vitest';
import type { Stats, Sum, Tools } from '../../../protocol/stats.ts';
import { keep } from '../../frame/kept.ts';
import { wear } from '../../frame/look.ts';
import { world } from '../../goals/tests/world.tsx';
import { FigurePanes } from '../board/panes.tsx';
import { OwnRange } from '../own-range.tsx';
import { PeriodChoice, useWish } from '../period-choice.tsx';
import { nameOf, periodOf, type Wish } from '../periods.ts';

const page = world();
beforeEach(() => keep('stats agents by', undefined));
const sum = (more: Partial<Sum> = {}): Sum => ({ turns: 1, time: 60_000, input: 0, cacheRead: 0, cacheWritten: 0, output: 0, share: null, price: null, unpriced: 0, byKey: null, warm: 0, cold: 0, lost: { tokens: 0, share: null, price: null }, ...more });
const one = (adapter: string, tokens: number) => ({ adapter, tokens, time: 60_000, price: null });
const days = [{ ...sum(), day: '2026-12-23', agents: [one('claude', 3000), one('codex', 1000)] }, { ...sum(), day: '2026-12-24', agents: [one('codex', 4000)] }];
const stats = {
  total: sum({ input: 1000, cacheWritten: 1000, cacheRead: 8000, cold: 2, lost: { tokens: 700, share: null, price: null } }), before: null, days,
  agents: [{ adapter: 'claude', ...sum({ input: 500, cacheRead: 2500 }) }, { adapter: 'codex', ...sum({ input: 500, cacheWritten: 1000, cacheRead: 5500 }) }],
} as unknown as Stats;
const tools: Tools = { from: '2026-12-23', to: '2026-12-24', kinds: [{ kind: 'run', count: 9, failed: 2, days: [{ day: '2026-12-23', count: 8 }, { day: '2026-12-24', count: 1 }] }, { kind: 'other', count: 1, failed: 0, days: [{ day: '2026-12-24', count: 1 }] }] };
const now = new Date('2026-12-24T12:00').getTime();
const draw = (more: Partial<Stats> = {}) => render(<FigurePanes stats={{ ...stats, ...more }} days={days.map((day) => ({ day: day.day, sum: day }))} query={{ from: '2026-12-23', to: '2026-12-24' }} now={now} />);
const where = '/api/stats/tools?from=2026-12-23&to=2026-12-24';
const lines = (of: HTMLElement) => within(of).getAllByRole('listitem').map(({ textContent }) => textContent);

test('who used how much: of all days together, and of the one that is read by the keys', async () => {
  page.core([], { [where]: tools });
  draw();
  const pane = screen.getByRole('region', { name: 'By agent' });
  expect(lines(pane)).toEqual(['Codex5K63%', 'Claude3K38%']);
  const plot = within(pane).getByRole('slider');
  fireEvent.keyDown(plot, { key: 'ArrowLeft' });
  expect(lines(pane)).toEqual(['Codex1K25%', 'Claude3K75%']);
  expect(plot.getAttribute('aria-valuetext')).toContain('Claude: 3K');
  await userEvent.click(within(pane).getByRole('radio', { name: 'Agent time' }));
  expect(within(pane).getByText('2 min')).toBeTruthy();
});

test('how much came out of the cache, and what a cold one cost; without any word of a cache nothing is claimed', () => {
  page.core([], { [where]: tools });
  const { unmount } = draw();
  const pane = screen.getByRole('region', { name: 'From the cache' });
  expect(within(pane).getByText('80%', { selector: '.lead b' })).toBeTruthy();
  expect(lines(pane)).toEqual(['Claude83%', 'Codex79%']);
  expect(within(pane).getByText('2 turns began with a cold cache: 700 tokens were written again.')).toBeTruthy();
  unmount();
  draw({ total: sum({ input: 5 }) });
  expect(screen.queryByRole('region', { name: 'From the cache' })).toBeNull();
});

test('a row for each kind of tool, with its number and how many failed', async () => {
  page.core([], { [where]: tools });
  draw();
  const pane = await screen.findByRole('region', { name: 'Tools used' });
  expect(within(pane).getAllByRole('row').map(({ textContent }) => textContent)).toEqual(['Commands92 failed', 'Other tools1']);
  expect([...pane.querySelectorAll('i')].map((dot) => (dot as HTMLElement).dataset.level)).toEqual(['4', '1', '0', '1']);
  expect(within(pane).getByText('10 calls')).toBeTruthy();
});

test('any days one likes: by a name or by the first and last, never ones that are the wrong way round', async () => {
  const wishes: Wish[] = [];
  render(<OwnRange wish={{ unit: 'week', back: 0 }} period={{ from: '2026-12-20', to: '2026-12-22' }} onChange={(wish) => wishes.push(wish)} />);
  await userEvent.click(screen.getByRole('button', { name: 'Other days…' }));
  fireEvent.change(screen.getByLabelText('From', { selector: 'input' }), { target: { value: '2026-12-23' } });
  expect(screen.getByRole('status').textContent).toMatch(/first day has to come before/);
  expect(screen.getByRole('button', { name: 'Show these days' }).getAttribute('aria-disabled')).toBe('true');
  fireEvent.change(screen.getByLabelText('From', { selector: 'input' }), { target: { value: '2026-12-02' } });
  expect(screen.getByRole('status').textContent).toBe('21 days');
  await userEvent.click(screen.getByRole('button', { name: 'Show these days' }));
  expect(wishes).toEqual([{ unit: 'month', back: 0, days: { from: '2026-12-02', to: '2026-12-22' } }]);
  expect(periodOf(wishes[0]!, now, null)).toEqual({ from: '2026-12-02', to: '2026-12-22' });
  expect(nameOf(wishes[0]!, wishes[0]!.days!)).toMatch(/12\/2.*12\/22/);
});

test('with days of one’s own no other choice is on, so that each can be pressed; a style without them shows what it can name, and they are kept', async () => {
  function Days() {
    const [wish, setWish] = useWish('stats wish', { unit: 'week', back: 0 });
    return <PeriodChoice wish={wish} period={periodOf(wish, now, null)} units={['week', 'month']} onChange={setWish} />;
  }
  const isOn = () => screen.getAllByRole<HTMLInputElement>('radio').filter(({ checked }) => checked).map(({ value }) => value);
  const own: Wish = { unit: 'month', back: 0, days: { from: '2026-12-02', to: '2026-12-22' } };
  keep('stats wish', own);
  wear({ shape: 'affect' });
  render(<Days />);
  expect(isOn()).toEqual([]);
  expect(await screen.findByRole('button', { name: /12\/2.*12\/22/ })).toBeTruthy();
  expect(screen.queryByRole('group')).toBeNull();
  inReact(() => wear({ shape: 'cinder' }));
  expect(isOn()).toEqual(['month']);
  expect(screen.getByRole('group', { name: 'Last 30 days' })).toBeTruthy();
  inReact(() => wear({ shape: 'affect' }));
  expect(await screen.findByRole('button', { name: /12\/2.*12\/22/ })).toBeTruthy();
  await userEvent.click(screen.getAllByRole('radio')[1]!);
  expect(isOn()).toEqual(['month']);
  inReact(() => wear({ shape: 'cinder' }));
  keep('stats wish', undefined);
});
