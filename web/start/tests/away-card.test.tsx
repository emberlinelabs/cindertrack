import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';
import type { Away } from '../../../protocol/stats.ts';
import { world } from '../../goals/tests/world.tsx';
import { chatLine } from '../../live/tests/help.ts';
import { AwayCard } from '../away-card.tsx';

const page = world();
const to = Date.now();
const line = (is: Away['lines'][number]['is'], chatId: string, more: object = {}): Away['lines'][number] => ({ is, chatId, goalId: null, adapter: 'claude', title: `Chat ${chatId}`, at: to - 60_000, said: null, ...more });
const away = (...lines: Away['lines']): Away => ({ from: to - 300 * 60_000, to, time: 134 * 60_000, lines });

test('it tells what needs the person, what failed and what is done, each with the way there, until it was seen', async () => {
  let now: Away | null = away(line('asks', 'a', { said: 'Delete all six?' }), line('failed', 'f', { said: 'No answer' }), line('done', 'd', { said: 'Tests pass', files: 4, added: 121, removed: 70 }));
  const sent = page.core([], { '/api/away': () => now, 'POST /api/away': () => (now = null) });
  render(<AwayCard />);
  page.shows([], [chatLine('a', { state: 'asking' }), chatLine('f'), chatLine('d')]);
  const card = await screen.findByRole('region', { name: 'While you were away' });
  expect(within(card).getByText('1 needs you, 1 failed, 1 done')).toBeTruthy();
  expect(within(card).getByText('2 hr 14 min')).toBeTruthy();
  expect(within(card).getAllByRole('listitem').map((one) => within(one).getByRole('img').getAttribute('aria-label'))).toEqual(['Awaiting decision', 'failed', 'done']);
  expect(within(card).getByText('+121')).toBeTruthy();
  await userEvent.click(within(card).getByRole('button', { name: /^Answer/ }));
  expect(location.pathname).toBe('/chat/a');
  await userEvent.click(within(card).getByRole('button', { name: 'All seen' }));
  expect(sent).toEqual([{ method: 'POST', where: '/api/away', body: { to } }]);
  expect(screen.queryByRole('region')).toBeNull();
});

test('what was answered meanwhile is not told any more, and with nothing left there is no card', async () => {
  page.core([], { '/api/away': away(line('asks', 'answered'), ...Array.from({ length: 7 }, (_, n) => line('done', `d${n}`))) });
  const { unmount } = render(<AwayCard />);
  page.shows([], [chatLine('answered')]);
  expect(await screen.findByText('7 done')).toBeTruthy();
  expect(screen.getAllByRole('listitem')).toHaveLength(5);
  await userEvent.click(screen.getByRole('button', { name: '2 more' }));
  expect(screen.getAllByRole('listitem')).toHaveLength(7);
  unmount();
});
