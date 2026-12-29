import { act as acts, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Item } from '../../../protocol/items.ts';
import type { ChatLine } from '../../../protocol/wire.ts';
import { writer } from '../../chat/tests/rows.ts';
import { go, placeNow, usePlace } from '../../frame/place.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { SubAgent } from '../sub-agent.tsx';

const page = vi.fn(async (_chatId: string, _before: number, _most: number) => ({ items: [] as Item[], epoch: 0, more: false }));
beforeEach(async () => {
  await setLanguage('en');
  sessionStorage.clear();
  localStorage.clear();
  history.replaceState(null, '', '/');
  FakeSocket.all = [];
  page.mockClear();
  vi.stubGlobal('fetch', async () => Response.json({ agents: [], first: null }));
  openLive({ open: openFake, page });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(20_000);
});
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const changed = (its: Partial<ChatLine>) => acts(() => void FakeSocket.last.says({ type: 'lists', whole: false, projects: [], chats: [chatLine('p', { title: 'Parent', adapter: 'claude', ...its })], goals: [], gone: [] }));
const told = (items: Item[], reset = true) => acts(() => void FakeSocket.last.says({ type: 'rows', chatId: 'p', cursor: { epoch: 0, seq: 99 }, reset, items: [...items] }));
const standing = () => document.querySelector('.crew-line [role="status"]')?.textContent;
const doing = () => FakeSocket.last.of('do').map(({ action }) => action);

function Here() {
  const place = usePlace();
  return place.view === 'helper' ? <SubAgent key={place.helperId} chatId={place.chatId} helperId={place.helperId} itemId={place.itemId} /> : null;
}
function opens(helperId: string, its: Partial<ChatLine> = {}): void {
  FakeSocket.last.greets([chatLine('p', { title: 'Parent', adapter: 'claude', ...its })]);
  go({ view: 'helper', chatId: 'p', helperId });
  render(<Here />);
}

test('a sub agent has a page: what it was asked, what it did, how it stands, and the way to whoever called it', async () => {
  const it = writer();
  it.turn({ how: 'running' });
  it.asks('Look at it all');
  const docs = it.does({ kind: 'helper', title: 'Read the docs', wish: 'Read all of docs/', agent: 'Explore' });
  const code = it.does({ kind: 'helper', title: 'Read the code' }, 'running');
  it.says('Nine pages in all', { parent: docs.itemId });
  const deep = it.does({ kind: 'helper', title: 'Count words' }, 'ok', undefined, { parent: docs.itemId });
  it.says('Of the main agent');
  opens(docs.itemId, { state: 'working' });
  told(it.rows);
  expect(screen.getByRole('heading', { level: 1, name: 'Read the docs' })).toBeTruthy();
  expect(screen.getByText('Read all of docs/')).toBeTruthy();
  expect(screen.getByText('Nine pages in all')).toBeTruthy();
  expect(screen.queryByText('Of the main agent')).toBeNull();
  expect(screen.getByText('Only its parent agent writes to it')).toBeTruthy();
  expect(standing()).toBe('done');
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
  // Nothing is done with it that is done with a chat.
  expect(screen.queryByRole('button', { name: /Branch|Go on in a new chat/ })).toBeNull();
  expect(screen.getByRole('link', { name: 'subagent of Parent' }).getAttribute('href')).toBe(`/chat/p?at=${docs.itemId}`);
  // One it called itself has its page too, and leads back here.
  expect(screen.getByRole('link', { name: /^Count words/ }).getAttribute('href')).toBe(`/chat/p/agent?path=${encodeURIComponent(`act:${deep.itemId}`)}`);

  // The other one of the same turn takes its place.
  const steps = history.length;
  await userEvent.click(screen.getByRole('button', { name: 'Subagents called with it' }));
  await userEvent.click(screen.getByRole('menuitemradio', { name: /Read the code/ }));
  expect([placeNow(), history.length]).toEqual([{ view: 'helper', chatId: 'p', helperId: code.itemId }, steps]);
  expect(standing()).toBe('working');
});

test('one that works on in the background is stopped from its page, and says when it is over', async () => {
  const it = writer();
  it.turn();
  const docs = it.does({ kind: 'helper', title: 'Read the docs' });
  it.says('On my way', { parent: docs.itemId });
  opens(docs.itemId, { background: [{ id: 'task-1', kind: 'helper', title: 'Read the docs', since: 1, itemId: docs.itemId, canStop: true }] });
  told(it.rows);
  expect(standing()).toBe('working');
  await userEvent.click(screen.getByRole('button', { name: 'Stop' }));
  expect(doing()).toEqual([{ type: 'stop-background', chatId: 'p', backgroundId: 'task-1' }]);
  changed({ background: [] });
  expect(standing()).toBe('done');
});

test('only what it asks itself stands on its page', async () => {
  const it = writer();
  it.turn({ how: 'running' });
  const docs = it.does({ kind: 'helper', title: 'Read the docs' }, 'running');
  const command = (what: string) => ({ kind: 'permission' as const, act: { kind: 'run' as const, command: what }, fields: [], choices: [{ id: 'y', allows: true, lasts: 'once' as const }, { id: 'n', allows: false, lasts: 'once' as const }] });
  const asks = (id: string, what: string, parent: string | null) => it.put('ask', { askId: id, ask: command(what), answer: null, state: 'open', by: null }, { itemId: `ask:${id}`, parent });
  asks('mine', 'npm run docs', docs.itemId);
  asks('other', 'rm -r build', null);
  opens(docs.itemId, { state: 'asking', since: 1 });
  told(it.rows);
  expect(standing()).toBe('waits for your permission');
  expect(await screen.findByText('npm run docs')).toBeTruthy();
  expect(screen.queryByText('rm -r build')).toBeNull();
});

test('one far up is looked for among older rows; when all are here and it is not, the page says so', async () => {
  const it = writer();
  it.turn();
  const docs = it.does({ kind: 'helper', title: 'Read the docs' }, 'failed', { text: 'No such model' });
  const older = [...it.rows];
  it.says('Later');
  page.mockImplementation(async () => ({ items: older, epoch: 0, more: true }));
  opens(docs.itemId);
  told(it.rows.slice(-1));
  expect(await screen.findByRole('heading', { level: 1, name: 'Read the docs' })).toBeTruthy();
  expect(page.mock.calls).toEqual([['p', it.rows.at(-1)!.firstSeq, 200]]);
  expect(screen.getByText('No such model')).toBeTruthy();
  expect(screen.getByText('Its agent did not tell how it worked')).toBeTruthy();

  page.mockImplementation(async () => ({ items: [], epoch: 0, more: false }));
  acts(() => go({ view: 'helper', chatId: 'p', helperId: 'none' }));
  await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('There is no such subagent'));
  expect(screen.getByRole('link', { name: 'subagent of Parent' }).getAttribute('href')).toBe('/chat/p');
});

test('what it was asked can be copied, and nothing goes back or branches from there', async () => {
  const it = writer();
  it.turn();
  it.asks('Look at it all');
  const docs = it.does({ kind: 'helper', title: 'Read the docs', wish: 'Read all of docs/' });
  it.says('Nine pages in all', { parent: docs.itemId });
  opens(docs.itemId);
  told(it.rows);
  await userEvent.click(screen.getByRole('button', { name: 'With this message' }));
  expect(screen.getAllByRole('menuitem').map((one) => one.textContent)).toEqual(['Copy the message']);
});
