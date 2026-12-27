import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';
import { goalLine } from '../../goals/tests/help.ts';
import { world } from '../../goals/tests/world.tsx';
import { chatLine } from '../../live/tests/help.ts';
import { Compare } from '../page.tsx';

const page = world();
const id = 'comparedabcd';
const one = (chatId: string, name: string, more = {}) => chatLine(chatId, { title: `${name}: add tax`, compared: id, branch: `goal/${chatId}`, cutFrom: 'main', ...more });
const home = { ways: [{ how: 'merge', lands: { key: 'land.merge', values: { branch: 'goal/a', into: 'main' }, text: 'Merge goal/a into main.', seen: 's' } }] };

test('what each model did stands side by side; one is taken home, and the others are offered to be put away', async () => {
  page.core([], { '/api/chats/a/home': home, '/api/chats/b/home': { ways: [] }, '/api/chats/a/goals': { used: 0.01, cap: null }, '/api/chats/b/goals': { used: null, cap: null } });
  render(<Compare id={id} />);
  page.shows([], [one('a', 'Opus'), one('b', 'Luna', { state: 'working', createdAt: 2 }), chatLine('x', { title: 'Other' })]);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('add tax');
  expect(screen.getAllByRole('article').map((article) => article.getAttribute('aria-label'))).toEqual(['Opus', 'Luna']);
  const opus = within(screen.getByRole('article', { name: 'Opus' }));
  expect(opus.getByText('Nothing was checked')).toBeTruthy();
  await userEvent.click(await opus.findByRole('button', { name: 'Take this one' }));
  expect(page.actions().at(-1)).toMatchObject({ type: 'goal-home', chatId: 'a', how: 'merge' });
  page.tells([goalLine('g', { leadChatId: 'a', state: 'done' })]);
  expect(await screen.findByText(/Opus was taken/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Take this one' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Put the other away' }));
  await waitFor(() => expect(page.actions().at(-1)).toMatchObject({ type: 'archive', chatId: 'b', archived: true }));
});

test('a chat that was named anew gives its whole name to the page', () => {
  page.core([]);
  render(<Compare id={id} />);
  page.shows([], [one('a', 'Opus', { title: 'Tax' })]);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Tax');
});

test('without any of them left it says so', () => {
  page.core([]);
  render(<Compare id={id} />);
  page.shows([], [one('a', 'Opus', { archivedAt: 1 })]);
  expect(screen.getByText('These chats are not in the list any more')).toBeTruthy();
});
