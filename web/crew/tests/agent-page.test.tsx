import { act as acts, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Item } from '../../../protocol/items.ts';
import type { ChatLine, HelperLine } from '../../../protocol/wire.ts';
import { writer } from '../../chat/tests/rows.ts';
import { keepPanel, panelOf } from '../../frame/open-tabs.ts';
import { go, placeNow, usePlace } from '../../frame/place.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake, words } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { AgentPage } from '../agent-page.tsx';
import { ownBeside } from '../where.ts';

const [fox, owl] = ['fox000000000', 'owl000000000'];
const helper = (id: string, its: Partial<HelperLine> = {}, more: Partial<ChatLine> = {}): ChatLine =>
  chatLine(id, { title: id.slice(0, 3), parentChatId: 'p', helper: { state: 'running', place: null, beganAt: 1, asks: null, endedAt: null, how: null, name: id, goalId: null, role: null, ...its }, ...more });

beforeEach(async () => {
  await setLanguage('en');
  sessionStorage.clear();
  localStorage.clear();
  history.replaceState(null, '', '/chat/p');
  FakeSocket.all = [];
  vi.stubGlobal('fetch', async (address: string) => Response.json(address.endsWith('/helpers') ? { helpers: [] } : { agents: [], first: null }));
  openLive({ open: openFake, page: async () => ({ items: [], epoch: 0, more: false }) });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(20_000);
});
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const told = (chatId: string, items: Item[]) => acts(() => void FakeSocket.last.says({ type: 'rows', chatId, cursor: { epoch: 0, seq: 99 }, reset: true, items: [...items] }));
function Here({ isAlone }: { isAlone: boolean }) {
  const place = usePlace();
  return place.view === 'agent' ? <AgentPage chatId={place.chatId} path={place.path} itemId={place.itemId} isAlone={isAlone} /> : null;
}
function opens(at: Parameters<typeof go>[0], chats: ChatLine[], isAlone = false): void {
  FakeSocket.last.greets(chats);
  go(at);
  render(<Here isAlone={isAlone} />);
}
const nameButton = (name: string) => screen.findByRole('button', { name: `${name}, Choose another subagent` });

/** Two of its own, one of them through, and two with a chat, one of them through. */
function family() {
  const it = writer(10_000);
  it.turn({ how: 'running' });
  const code = it.does({ kind: 'helper', title: 'Read the code', agent: 'Explore' });
  const docs = it.does({ kind: 'helper', title: 'Read the docs', agent: 'Explore', wish: 'Read all of docs/' }, 'running');
  it.says('Nine pages in all', { parent: docs.itemId });
  const parent = chatLine('p', { title: 'Parent', adapter: 'claude', state: 'working' });
  return { rows: it, docs, code, chats: [parent, helper(fox, { beganAt: 90_000 }, { state: 'working', since: 1 }), helper(owl, { state: 'ended', how: 'failed', beganAt: 1, endedAt: 9 })] };
}

test('a subagent with a chat is read and written to beside its parent, and its name leads to all the others, those at work first', async () => {
  const { rows, docs, chats } = family();
  opens({ view: 'agent', chatId: 'p', path: fox }, chats);
  told('p', rows.rows);
  told(fox, [words(1, 'Thirty tests more')]);
  expect(await screen.findByText('Thirty tests more')).toBeTruthy();
  expect(await screen.findByRole('combobox')).toBeTruthy();
  // The parent has a talk and a box of the same names.
  expect(within(screen.getByRole('region', { name: 'fox' })).getByRole('region', { name: 'The talk' })).toBeTruthy();
  expect(within(screen.getByRole('group', { name: 'fox' })).getByRole('combobox')).toBeTruthy();
  // The person is at the parent: what agents show, and what rings, goes by that.
  expect(FakeSocket.last.of('visible').some(({ chatId }) => chatId === fox)).toBe(false);

  const steps = history.length;
  await userEvent.click(await nameButton('fox'));
  const lines = screen.getAllByRole('menuitemradio');
  expect(lines.map((one) => [one.querySelector('bdi')!.textContent, one.querySelector('.mark')!.getAttribute('aria-label'), one.getAttribute('aria-checked')])).toEqual([
    ['Read the docs', 'working', 'false'], ['fox', 'working', 'true'], ['Read the code', 'done', 'false'], ['owl', 'failed', 'false'],
  ]);
  await userEvent.click(lines[0]!);
  // Leafing through them is no way one would want to walk back.
  expect([placeNow(), history.length]).toEqual([ownBeside('p', docs.itemId), steps]);
  expect(await screen.findByText('Nine pages in all')).toBeTruthy();
  expect(screen.getByText('Only its parent agent writes to it')).toBeTruthy();
  expect(screen.queryByRole('combobox')).toBeNull();
});

test('who chose another one in the menu goes on from its name', async () => {
  const { rows, chats } = family();
  opens({ view: 'agent', chatId: 'p', path: fox }, chats);
  told('p', rows.rows);
  for (const [from, to] of [['fox', 'Read the docs'], ['Read the docs', 'owl'], ['owl', 'fox']] as const) {
    (await nameButton(from)).focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.click(screen.getByRole('menuitemradio', { name: new RegExp(to) }));
    const its = await nameButton(to);
    await waitFor(() => expect(document.activeElement).toBe(its));
  }
});

test('each says what it runs on; those of one name say when they began, and stay lines of their own', async () => {
  const faults = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { rows, chats } = family();
  for (const _ of 'ab') rows.does({ kind: 'helper', title: 'Read it again', agent: 'Explore' });
  opens({ view: 'agent', chatId: 'p', path: fox }, chats);
  told('p', rows.rows);
  await userEvent.click(await nameButton('fox'));
  const factOf = (name: RegExp) => screen.getAllByRole('menuitemradio', { name }).map((line) => line.querySelector('small')!.textContent);
  expect(factOf(/Read the docs/)).toEqual(['Explore']);
  expect(factOf(/Read it again/)).toEqual([expect.stringMatching(/\d:\d\d/), expect.stringMatching(/\d:\d\d/)]);
  expect(faults.mock.calls.filter(([said]) => String(said).includes('same key'))).toEqual([]);
});

test('each can be opened in the middle; one without a chat leaves the panel beside it then, and what stood there before comes back', async () => {
  const { rows, docs, chats } = family();
  opens({ view: 'agent', chatId: 'p', path: fox }, chats);
  told('p', rows.rows);
  const files = { open: true, tab: 'files', path: 'a.ts' } as const;
  const kept = { open: true, tab: 'agent', path: fox, under: files } as const;
  keepPanel('p', kept);
  await userEvent.click(await screen.findByRole('button', { name: 'Open in the middle' }));
  // It has a panel of its own there. That of its parent stays as it was left.
  expect([placeNow(), panelOf('p')]).toEqual([{ view: 'chat', chatId: fox }, kept]);

  acts(() => go(ownBeside('p', docs.itemId)));
  await userEvent.click(await screen.findByRole('button', { name: 'Open in the middle' }));
  expect([placeNow(), panelOf('p')]).toEqual([{ view: 'helper', chatId: 'p', helperId: docs.itemId }, files]);
});

test('an address that is there before the core has told of its chat waits for it', async () => {
  const { rows, docs, chats } = family();
  go(ownBeside('p', docs.itemId));
  render(<Here isAlone={false} />);
  expect(screen.getByRole('status').textContent).toBe('Loading…');
  acts(() => void FakeSocket.last.greets(chats));
  told('p', rows.rows);
  expect(await screen.findByText('Nine pages in all')).toBeTruthy();
});

test('what an agent’s own subagent asks stands under the talk already, and beside it only where the talk is covered', async () => {
  const { rows, docs, chats } = family();
  const ask = { kind: 'permission' as const, act: { kind: 'run' as const, command: 'npm run docs' }, fields: [], choices: [{ id: 'y', allows: true, lasts: 'once' as const }, { id: 'n', allows: false, lasts: 'once' as const }] };
  rows.put('ask', { askId: 'mine', ask, answer: null, state: 'open', by: null }, { itemId: 'ask:mine', parent: docs.itemId });
  opens(ownBeside('p', docs.itemId), chats);
  told('p', rows.rows);
  expect(await screen.findByText('waits for your permission')).toBeTruthy();
  expect(document.querySelector('.ask-card')).toBeNull();
});

test('in the place of the talk the same question can be answered there', async () => {
  const { rows, docs, chats } = family();
  const ask = { kind: 'permission' as const, act: { kind: 'run' as const, command: 'npm run docs' }, fields: [], choices: [{ id: 'y', allows: true, lasts: 'once' as const }, { id: 'n', allows: false, lasts: 'once' as const }] };
  rows.put('ask', { askId: 'mine', ask, answer: null, state: 'open', by: null }, { itemId: 'ask:mine', parent: docs.itemId });
  opens(ownBeside('p', docs.itemId), chats, true);
  told('p', rows.rows);
  await waitFor(() => expect(document.querySelector('.ask-card')!.textContent).toContain('npm run docs'));
});

test('a subagent that is gone says so, and the others are still at hand', async () => {
  const { rows, chats } = family();
  opens(ownBeside('p', 'none'), chats);
  told('p', rows.rows);
  for (const [at, said] of [[ownBeside('p', 'none'), 'There is no such subagent'], [{ view: 'agent', chatId: 'p', path: 'gone00000000' }, 'The chat of this subagent was deleted']] as const) {
    acts(() => go(at));
    expect(await screen.findByRole('heading', { name: said })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open in the middle' })).toBeNull();
    await userEvent.click(await nameButton('Subagent'));
    await userEvent.click(screen.getByRole('menuitemradio', { name: /fox/ }));
    expect(placeNow()).toEqual({ view: 'agent', chatId: 'p', path: fox });
  }
  acts(() => go({ view: 'agent', chatId: 'p' }));
  expect(await screen.findByRole('heading', { name: 'There is no such subagent' })).toBeTruthy();
});
