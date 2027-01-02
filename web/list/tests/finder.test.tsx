import { act as inReact, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import { wear } from '../../frame/look.ts';
import { go, placeNow } from '../../frame/place.ts';
import { forgetAnswers } from '../../live/answers.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import { agent, agentsOf, coreOf, keepsSettings } from '../../settings/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { ChatMenu } from '../chat-menu.tsx';
import { Finder } from '../finder.tsx';

const chat = chatLine('c', { title: 'Cart total' });
// It brings all pages of the settings along, which takes its time here.
beforeAll(() => import('../to-find.ts'), 60_000);
beforeEach(async () => {
  await setLanguage('en');
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  FakeSocket.all = [];
  openLive({ open: openFake });
});
afterEach(() => {
  forgetAnswers();
  closeLive();
  vi.unstubAllGlobals();
});

/** Opens it over the chat and types: gives the names of what is found to do. */
async function seek(words: string): Promise<string[]> {
  coreOf({ '/api/agents': agentsOf(agent('claude', 'Claude')), ...keepsSettings() });
  go({ view: 'chat', chatId: 'c' });
  render(<><ChatMenu chatId="c" button={<button type="button">Menu</button>} /><Finder /></>);
  inReact(() => void FakeSocket.last.opens());
  FakeSocket.last.greets([chat]);
  fireEvent.keyDown(document, { key: 'k', ctrlKey: true, metaKey: false });
  await userEvent.type(await screen.findByRole('combobox'), words);
  const names = () => screen.queryAllByRole('option').filter((one) => one.closest('[aria-label="Do"]')).map((one) => one.querySelector('.name bdi')!.textContent);
  await waitFor(() => expect(names().length).toBeGreaterThan(0));
  return names();
}

test('a page of the settings is found by the word one has for it, and so is the look itself', async () => {
  expect(await seek('dark mode')).toEqual(['Night', 'Appearance']);
  await userEvent.keyboard('{ArrowDown}');
  await waitFor(() => expect(document.querySelector('[role="option"][aria-selected="true"]')?.textContent).toContain('Appearance'));
  await userEvent.keyboard('{Enter}');
  await waitFor(() => expect(placeNow()).toEqual({ view: 'settings', page: 'look' }));
});

test('an agent is found by what one wants of its page', async () => {
  expect(await seek('log out')).toContain('Claude');
});

test('a bug can be reported from there', async () => {
  expect((await seek('bug'))[0]).toBe('Report a bug…');
  await userEvent.keyboard('{Enter}');
  await waitFor(() => expect(placeNow()).toEqual({ view: 'settings', page: 'server:report' }));
});

test('a panel of the open chat is found by its name, and by another one people have for it', async () => {
  expect((await seek('console'))[0]).toBe('Terminal');
  await userEvent.keyboard('{Enter}');
  expect(placeNow()).toEqual({ view: 'terminal', chatId: 'c' });
});

test('what the menu of the open chat offers can be done from there; its pages open in the menu', async () => {
  expect((await seek('rename'))[0]).toBe('Rename');
  await userEvent.keyboard('{Enter}');
  expect(await screen.findByRole('textbox', { name: 'Name of the chat' })).toBeTruthy();
});

test('a commit is one word away', async () => {
  expect((await seek('commit'))[0]).toBe('Commit…');
  await userEvent.keyboard('{Enter}');
  expect(placeNow()).toEqual({ view: 'changes', chatId: 'c' });
});

test('the name of the open chat brings the chat, and not all that can be done with it', async () => {
  await seek('fork');
  await userEvent.clear(screen.getByRole('combobox'));
  await userEvent.type(screen.getByRole('combobox'), 'cart total');
  await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1));
});

test('from day to night: at once, and kept', async () => {
  const names = await seek('night');
  const sent = coreOf(keepsSettings());
  expect(names[0]).toBe('Night');
  await userEvent.keyboard('{Enter}');
  await waitFor(() => expect(sent).toEqual([{ method: 'POST', where: '/api/settings', body: { set: { colours: 'night' } } }]));
  expect(document.documentElement.dataset.look).toBe('night');
});

test('in Linen the key stands beside what has one, and the turns of the chat are found; elsewhere neither', async () => {
  const last = () => screen.getAllByRole('option').find((one) => one.textContent!.startsWith('Changes'));
  await seek('diff');
  expect(last()!.querySelector('kbd')).toBeNull();
  expect(screen.queryByText('What each turn changed')).toBeNull();
  cleanup();
  wear({ shape: 'affect' });
  const names = await seek('diff');
  expect(last()!.querySelector('kbd')!.textContent).toBe('G');
  expect(names).toContain('What each turn changed');
  wear({ shape: 'cinder' });
});
