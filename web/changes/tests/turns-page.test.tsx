import { act as inReact, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';
import type { Turns } from '../../../protocol/stats.ts';
import { keep } from '../../frame/kept.ts';
import { wear } from '../../frame/look.ts';
import { world } from '../../goals/tests/world.tsx';
import { chatLine } from '../../live/tests/help.ts';
import { Changes } from '../page.tsx';
import { TurnsPage } from '../turns-page.tsx';

const page = world();
const turn = (id: string, more: Partial<Turns['turns'][number]> = {}): Turns['turns'][number] => ({ id, itemId: `m-${id}`, asked: `Ask ${id}`, at: 1000, to: 61_000, how: 'done', changes: [], ...more });
const draw = (chatId: string, turns: Turns['turns'], part = {}) => {
  page.core([], { [`/api/chats/${chatId}/turns`]: { turns } });
  const drawn = render(<TurnsPage chatId={chatId} />);
  page.shows([], [chatLine(chatId, part)]);
  return drawn;
};

test('the last turn stands first, each with what is left of its changes, its files behind a press', async () => {
  draw('a', [
    turn('one', { changes: [{ path: '/w/p/src/clock.ts', how: 'new', added: 12, removed: 0 }, { path: '/w/p/src/clock.ts', how: 'edit', added: 3, removed: 1 }], counts: [{ path: '/w/p/src/clock.ts', added: 14, removed: 0 }] }),
    turn('two'),
    turn('three', { how: 'stopped', changes: [{ path: '/w/p/a.bin', how: 'edit' }] }),
  ]);
  const [last, middle, first] = await screen.findAllByRole('listitem');
  expect(within(last!).getByRole('link', { name: 'Ask three' }).getAttribute('href')).toBe('/chat/a?at=m-three');
  expect(last!.textContent).toContain('1 changed file');
  expect(last!.querySelector('.counts')).toBeNull();
  expect(middle!.textContent).toContain('No file changed');
  expect(first!.querySelector('.counts')!.textContent).toContain('+14');
  await userEvent.hover(document.querySelector('.steps > span')!);
  expect(screen.getByRole('region').querySelector('header')!.textContent).toContain('1, Ask one+14');
  await userEvent.click(within(first!).getByRole('button', { name: /1 changed file/ }));
  expect(first!.textContent).toContain('clock.ts');
});

test('the ways back are those of the message itself, and not there while the agent works', async () => {
  draw('b', [turn('one'), turn('two', { itemId: null, asked: null })]);
  await screen.findAllByRole('listitem');
  const more = screen.getAllByRole('button', { name: 'With this message' });
  expect(more).toHaveLength(1);
  await userEvent.click(more[0]!);
  expect(screen.getByRole('menuitem', { name: 'Go back to here, keep the files' })).toBeTruthy();
});

test('at work there is no way back', async () => {
  draw('c', [turn('one', { how: 'running', to: null })], { state: 'working' });
  await screen.findAllByRole('listitem');
  expect(screen.queryByRole('button', { name: 'With this message' })).toBeNull();
});

test('from many turns one is found by what was asked', async () => {
  draw('d', Array.from({ length: 12 }, (_, at) => turn(String(at), { asked: at === 4 ? 'A red button' : `Ask ${at}` })));
  await userEvent.type(await screen.findByRole('textbox', { name: 'Find in what was asked' }), 'red');
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
});

test('once the chat went back, the turns that were taken back are gone from here too', async () => {
  let turns = [turn('one'), turn('two')];
  page.core([], { '/api/chats/f/turns': () => ({ turns }) });
  render(<TurnsPage chatId="f" />);
  page.shows([], [chatLine('f')]);
  expect(await screen.findAllByRole('listitem')).toHaveLength(2);
  turns = [turn('one')];
  page.shows([], [chatLine('f', { cursor: { epoch: 2, seq: 9 } })]);
  await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
});

test('another style worn while the turns are open shows the changes, and the turns again once it is back', async () => {
  page.core([], { '/api/chats/e/turns': { turns: [turn('one')] } });
  wear({ shape: 'affect' });
  keep('changes view e', { is: 'turns' });
  render(<Changes chatId="e" />);
  page.shows([], [chatLine('e')]);
  expect(await screen.findByText('Ask one')).toBeTruthy();
  inReact(() => wear({ shape: 'cinder' }));
  expect(screen.queryByText('Ask one')).toBeNull();
  expect(screen.queryByRole('radio', { name: 'Turns' })).toBeNull();
  expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Changes' }).checked).toBe(true);
  inReact(() => wear({ shape: 'affect' }));
  expect(await screen.findByText('Ask one')).toBeTruthy();
  inReact(() => wear({ shape: 'cinder' }));
});
