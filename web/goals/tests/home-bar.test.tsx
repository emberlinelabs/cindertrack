import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';
import { placeNow } from '../../frame/place.ts';
import { chatLine } from '../../live/tests/help.ts';
import { HomeBar } from '../home-bar.tsx';
import { goalLine } from './help.ts';
import { world } from './world.tsx';

const page = world();
const way = (how: string, key: string, text: string) => ({ how, lands: { key, values: { branch: 'goal/x', into: 'main' }, text, seen: `seen ${how}` } });
const ways = { '/api/chats/c/home': { ways: [way('merge', 'land.merge', 'Merge goal/x into main.'), way('pull-request', 'land.pull-request', 'Opens a request.')] } };
const own = chatLine('c', { branch: 'goal/x', cutFrom: 'main' });

test('a chat in a folder of its own is merged by one press, and is a goal from then on', async () => {
  page.core([], ways);
  render(<HomeBar chatId="c" stamp="" />);
  page.shows([], [own]);
  expect(await screen.findByText('Merge goal/x into main.')).toBeTruthy();
  expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Create PR into main', 'Merge into main']);
  await userEvent.click(screen.getByRole('button', { name: 'Merge into main' }));
  const press = page.actions().at(-1)!;
  expect(press).toMatchObject({ type: 'goal-home', chatId: 'c', how: 'merge', seen: 'seen merge' });
  await page.answers({ code: 'goal-moved', text: 'It is another one now.' });
  expect(await screen.findByText('It is another one now.')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Merge into main' }));
  await page.answers();
  await waitFor(() => expect(placeNow()).toMatchObject({ view: 'goal', goalId: (page.actions().at(-1) as { goalId: string }).goalId }));
});

test('where a goal speaks for the folder, or there is none, nothing stands here; while the agent works nothing can be pressed', async () => {
  page.core([], ways);
  render(<HomeBar chatId="c" stamp="" />);
  page.shows([goalLine('g')], [own]);
  expect(screen.queryByRole('button')).toBeNull();
  page.shows([], [chatLine('c')]);
  expect(screen.queryByRole('button')).toBeNull();
  page.shows([], [{ ...own, state: 'working' }]);
  expect((await screen.findByRole('button', { name: 'Merge into main' })).getAttribute('aria-disabled')).toBe('true');
});
