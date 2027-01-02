import { act as inReact, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';
import { world } from '../../goals/tests/world.tsx';
import { chatLine, row } from '../../live/tests/help.ts';
import type { ChatLine } from '../../../protocol/wire.ts';
import { NowPill } from '../now-pill.tsx';

const page = world();
const since = Date.now() - 4 * 60_000;
const asks = (id: string, ago: number): ChatLine => chatLine(id, { title: `Asks ${id}`, state: 'asking', since: since - ago });
const works = (id: string, more: Partial<ChatLine> = {}): ChatLine => chatLine(id, { title: `Works ${id}`, state: 'working', since, doing: { kind: 'read', text: '/p/session.ts' }, ...more });
const permission = (id: string) => ({ items: [row(1, 'ask', { askId: `ask-${id}`, state: 'open', answer: null, by: null, ask: { kind: 'permission', act: { kind: 'run', command: `push ${id}` }, fields: [], choices: [{ id: 'yes', allows: true, lasts: 'once' }, { id: 'no', allows: false, lasts: 'once' }] } })], epoch: 0, more: false });
const answers = { '/api/chats/a/items?limit=60': permission('a'), '/api/chats/b/items?limit=60': permission('b') };

test('nothing runs and nothing waits: there is no pill', () => {
  page.core([]);
  const { container } = render(<NowPill />);
  page.shows([], [chatLine('c')]);
  expect(container.textContent).toBe('');
});

test('it counts what runs and what waits, and a press shows who waits longest, answered there, and then the next', async () => {
  page.core([], answers);
  render(<NowPill />);
  page.shows([], [asks('a', 0), asks('b', 9000), works('w'), chatLine('h', { title: 'Helps w', parentChatId: 'w', state: 'working', since, doing: { kind: 'run', text: 'npm test' } })]);
  await userEvent.click(screen.getByRole('button', { name: '1 running, 2 wait for you' }));
  const waits = screen.getByRole('region', { name: 'Awaiting decision' });
  expect(within(waits).getByRole('link', { name: 'Asks b' })).toBeTruthy();
  expect(within(waits).getByText('1 of 2')).toBeTruthy();
  await userEvent.click(within(waits).getByRole('button', { name: 'The next one' }));
  expect(within(waits).getByRole('link', { name: 'Asks a' })).toBeTruthy();
  await userEvent.click(within(waits).getByRole('button', { name: 'The one before' }));
  expect(await within(waits).findByText('push b')).toBeTruthy();
  const runs = screen.getByRole('region', { name: 'Running' });
  expect(within(runs).getAllByRole('link').map(({ textContent }) => textContent)).toEqual(['Works w', 'Helps w']);
  expect(within(runs).getByText('session.ts')).toBeTruthy();
  await userEvent.click(within(runs).getByRole('button', { name: 'Stop Helps w' }));
  expect(page.actions().at(-1)).toMatchObject({ type: 'stop', chatId: 'h' });
  await inReact(() => page.answers());
  page.shows([], [asks('a', 0), chatLine('b', { title: 'Asks b' }), works('w')]);
  expect(within(screen.getByRole('region', { name: 'Awaiting decision' })).getByRole('link').textContent).toBe('Asks a');
  expect(screen.queryByText('1 of 2')).toBeNull();
});

test('what cannot be answered in a line leads to where it is asked', async () => {
  page.core([], { '/api/chats/z/items?limit=60': { ...permission('z'), items: [row(1, 'ask', { askId: 'q', state: 'open', answer: null, by: null, ask: { kind: 'plan', text: 'First the form' } })] } });
  render(<NowPill />);
  page.shows([], [asks('z', 0)]);
  await userEvent.click(screen.getByRole('button', { name: '1 waits for you' }));
  expect(await screen.findByText('First the form')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Open chat' }));
  expect(location.pathname).toBe('/chat/z');
});
